package net.lynnv.dailyintro;

import com.mojang.brigadier.arguments.StringArgumentType;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ThreadLocalRandom;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.command.v2.ClientCommandRegistrationCallback;
import net.fabricmc.fabric.api.client.command.v2.ClientCommands;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.rendering.v1.hud.HudElementRegistry;
import net.fabricmc.loader.api.FabricLoader;
import net.lynnv.dailyintro.ClipLibrary.Clip;
import net.minecraft.client.Minecraft;
import net.minecraft.core.ClientAsset;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

public final class DailyIntroClient implements ClientModInitializer {
	private static final Logger LOGGER = LoggerFactory.getLogger("dailyintro");
	private static final String SKIN_HOST = "textures.minecraft.net";

	private static final WakeWatcher WATCHER = new WakeWatcher();
	private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
	private static List<Clip> clips = List.of();
	private static boolean openMoveScreen;

	public static List<Clip> clips() {
		return clips;
	}

	public static Path layoutFile() {
		return FabricLoader.getInstance().getConfigDir().resolve("daily-intro").resolve("layout.json");
	}

	/** {@code config/daily-intro/clips}, or the folder named by {@code -Ddailyintro.clips}. */
	public static Path clipsDir() {
		String override = System.getProperty("dailyintro.clips");
		if (override != null) {
			return Path.of(override);
		}
		return FabricLoader.getInstance().getConfigDir().resolve("daily-intro").resolve("clips");
	}

	public static List<Clip> reload() {
		clips = ClipLibrary.load(clipsDir());
		LOGGER.info("Daily Intro: {} clip(s) in {}", clips.size(), clipsDir());
		return clips;
	}

	/** A clip by its outfit name ("Aphrodite", any case) or by its folder name. */
	public static Clip clipNamed(String name) {
		String wanted = name.trim();
		return clips.stream()
				.filter(clip -> clip.label().equalsIgnoreCase(wanted) || clip.name().equals(wanted))
				.findFirst()
				.orElse(null);
	}

	@Override
	public void onInitializeClient() {
		reload();
		IntroPlayer.setLayout(IntroLayout.load(layoutFile()));
		HudElementRegistry.addLast(Identifier.fromNamespaceAndPath("dailyintro", "intro"), IntroPlayer::extract);
		ClientTickEvents.END_CLIENT_TICK.register(DailyIntroClient::tick);
		ClientCommandRegistrationCallback.EVENT.register((dispatcher, buildContext) -> dispatcher.register(
				ClientCommands.literal("dailyintro")
						.executes(context -> {
							String skin = wornSkinUrl(Minecraft.getInstance());
							if (skin == null) {
								context.getSource().sendFeedback(Component.literal("Daily Intro: you are wearing a default skin, so there is no outfit to look up."));
								return 0;
							}
							introduce(skin, true);
							return 1;
						})
						.then(ClientCommands.literal("stop").executes(context -> {
							IntroPlayer.stop();
							return 1;
						}))
						.then(ClientCommands.literal("move").executes(context -> {
							// Opened on the next tick: the chat screen is still closing right now.
							openMoveScreen = true;
							return 1;
						}))
						.then(ClientCommands.literal("reload").executes(context -> {
							context.getSource().sendFeedback(Component.literal("Daily Intro: " + reload().size() + " clip(s)."));
							return 1;
						}))
						.then(ClientCommands.literal("play")
								.executes(context -> {
									if (clips.isEmpty()) {
										context.getSource().sendFeedback(Component.literal("Daily Intro: no clips are recorded yet."));
										return 0;
									}
									Clip clip = clips.get(ThreadLocalRandom.current().nextInt(clips.size()));
									context.getSource().sendFeedback(Component.literal("Daily Intro: " + clip.label()));
									IntroPlayer.play(clip);
									return 1;
								})
								.then(ClientCommands.argument("clip", StringArgumentType.greedyString())
								.suggests((context, builder) -> {
									String typed = builder.getRemaining().toLowerCase(Locale.ROOT);
									clips.stream()
											.map(Clip::label)
											.filter(label -> label.toLowerCase(Locale.ROOT).startsWith(typed))
											.forEach(builder::suggest);
									return builder.buildFuture();
								})
								.executes(context -> {
									Clip clip = clipNamed(StringArgumentType.getString(context, "clip"));
									if (clip == null) {
										context.getSource().sendFeedback(Component.literal("Daily Intro: no clip with that name."));
										return 0;
									}
									IntroPlayer.play(clip);
									return 1;
								})))
		));
	}

	private static void tick(Minecraft client) {
		if (client.player == null || client.level == null) {
			return;
		}
		if (openMoveScreen) {
			openMoveScreen = false;
			reload();
			client.setScreenAndShow(new IntroMoveScreen());
		}
		String skin = WATCHER.tick(client.player.isSleeping(), client.level.getOverworldClockTime(), wornSkinUrl(client));
		if (skin != null) {
			introduce(skin, false);
		}
	}

	/** Address of the skin the player wears, or null for a built-in default skin. */
	private static String wornSkinUrl(Minecraft client) {
		if (client.player == null) {
			return null;
		}
		return client.player.getSkin().body() instanceof ClientAsset.DownloadedTexture downloaded ? downloaded.url() : null;
	}

	/** Fetch the worn skin, find the clip recorded from it, and play it. */
	private static void introduce(String skinUrl, boolean tellWhenMissing) {
		URI uri;
		try {
			uri = URI.create(skinUrl);
		} catch (IllegalArgumentException e) {
			return;
		}
		if (!SKIN_HOST.equals(uri.getHost())) {
			LOGGER.warn("Daily Intro: not fetching a skin from {}", uri.getHost());
			return;
		}
		Minecraft client = Minecraft.getInstance();
		List<Clip> library = reload();
		CompletableFuture<int[]> pixels = HTTP
				.sendAsync(HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(15)).build(), HttpResponse.BodyHandlers.ofInputStream())
				.thenApply(response -> {
					try {
						return ClipLibrary.readSkin(response.body());
					} catch (Exception e) {
						throw new IllegalStateException(e);
					}
				});
		pixels.whenCompleteAsync((skin, error) -> {
			if (error != null) {
				LOGGER.warn("Daily Intro: could not read the skin at {}", skinUrl, error);
				return;
			}
			int index = SkinMatcher.closest(library.stream().map(Clip::skin).toList(), skin);
			if (index >= 0) {
				IntroPlayer.play(library.get(index));
			} else {
				LOGGER.info("Daily Intro: no clip recorded for the skin at {}", skinUrl);
				if (tellWhenMissing && client.player != null) {
					client.player.sendSystemMessage(Component.literal("Daily Intro: no clip is recorded for this outfit yet."));
				}
			}
		}, client);
	}
}
