package net.lynnv.dailyintro;

import com.mojang.blaze3d.platform.NativeImage;
import java.nio.file.Files;
import java.util.concurrent.CompletableFuture;
import net.lynnv.dailyintro.ClipLibrary.Clip;
import net.lynnv.dailyintro.IntroLayout.Box;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.GuiPipeline;
import net.minecraft.client.renderer.texture.ExternalTextureProvider;
import net.minecraft.client.renderer.texture.TextureResources;
import net.minecraft.resources.Identifier;
import net.minecraft.util.ARGB;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Plays one clip on the HUD: the sheet is decoded off the render thread, uploaded as one texture,
 * and a frame is picked from it by elapsed time. The texture is released when the clip ends.
 *
 * The dancer fades in while already moving, rising a little into place; once it has arrived the
 * outfit's name appears underneath and grows to its full size. Both fade out together at the end.
 */
public final class IntroPlayer {
	private static final Logger LOGGER = LoggerFactory.getLogger("dailyintro");
	private static final Identifier TEXTURE = Identifier.fromNamespaceAndPath("dailyintro", "intro_sheet");
	private static final double FADE_IN_SECONDS = 0.8;
	private static final double FADE_OUT_SECONDS = 0.45;
	/** How far below its place the dancer starts, as a share of its height. */
	private static final double RISE_SHARE = 0.06;
	private static final double NAME_STARTS_SECONDS = 0.9;
	private static final double NAME_GROWS_SECONDS = 0.6;
	private static final float NAME_START_SCALE = 0.35f;
	/** Frame shape assumed for the box while no clip is loaded (move mode with an empty library). */
	private static final int DEFAULT_FRAME_WIDTH = 400;
	private static final int DEFAULT_FRAME_HEIGHT = 600;

	private static IntroLayout layout = IntroLayout.DEFAULT;
	private static Clip playing;
	private static boolean looping;
	private static TextureResources texture;
	private static int textureWidth;
	private static int textureHeight;
	private static long startedNanos;
	private static int request;

	private IntroPlayer() {
	}

	public static IntroLayout layout() {
		return layout;
	}

	public static void setLayout(IntroLayout next) {
		layout = next;
	}

	public static boolean isPlaying() {
		return playing != null;
	}

	/** Where the intro sits on a screen of this size, for the clip that is playing. */
	public static Box box(int screenWidth, int screenHeight, int lineHeight) {
		Clip clip = playing;
		return layout.box(
				screenWidth,
				screenHeight,
				clip == null ? DEFAULT_FRAME_WIDTH : clip.frameWidth(),
				clip == null ? DEFAULT_FRAME_HEIGHT : clip.frameHeight(),
				lineHeight
		);
	}

	/** Start a clip, replacing any clip that is playing. */
	public static void play(Clip clip) {
		play(clip, false);
	}

	/** Start a clip; a looping clip repeats, fully shown, until {@link #stop()}. */
	public static void play(Clip clip, boolean loop) {
		int mine = ++request;
		Minecraft client = Minecraft.getInstance();
		CompletableFuture
				.supplyAsync(() -> {
					try {
						return NativeImage.read(Files.readAllBytes(clip.sheet()));
					} catch (Exception e) {
						throw new IllegalStateException(e);
					}
				})
				.whenCompleteAsync((image, error) -> {
					if (error != null) {
						LOGGER.warn("Could not load intro clip {}", clip.name(), error);
						return;
					}
					try (image) {
						if (mine != request) {
							return;
						}
						release();
						texture = TextureResources.from2dImage(() -> "daily-intro-" + clip.name(), image);
						client.getTextureManager().registerProvider(TEXTURE, new ExternalTextureProvider(texture));
						textureWidth = image.getWidth();
						textureHeight = image.getHeight();
						playing = clip;
						looping = loop;
						startedNanos = System.nanoTime();
					}
				}, client);
	}

	public static void stop() {
		request++;
		release();
	}

	private static void release() {
		if (texture != null) {
			Minecraft.getInstance().getTextureManager().release(TEXTURE);
			texture.close();
			texture = null;
		}
		playing = null;
	}

	/** 0 to 1, fast at first and settling gently. */
	private static double easeOut(double t) {
		double clamped = Math.max(0.0, Math.min(1.0, t));
		return 1.0 - Math.pow(1.0 - clamped, 3);
	}

	/** Like {@link #easeOut} but swells slightly past 1 before settling, so the name lands with a pop. */
	private static double easeOutBack(double t) {
		double clamped = Math.max(0.0, Math.min(1.0, t));
		double overshoot = 1.70158;
		return 1.0 + (overshoot + 1.0) * Math.pow(clamped - 1.0, 3) + overshoot * Math.pow(clamped - 1.0, 2);
	}

	public static void extract(GuiGraphicsExtractor graphics) {
		Clip clip = playing;
		if (clip == null) {
			return;
		}
		double elapsed = (System.nanoTime() - startedNanos) / 1_000_000_000.0;
		double total = clip.seconds();
		if ((!looping && elapsed >= total) || Minecraft.getInstance().level == null) {
			release();
			return;
		}
		double arrive = looping ? 1.0 : easeOut(elapsed / FADE_IN_SECONDS);
		double leave = looping ? 1.0 : Math.max(0.0, Math.min(1.0, (total - elapsed) / FADE_OUT_SECONDS));
		double nameIn = looping ? 1.0 : (elapsed - NAME_STARTS_SECONDS) / NAME_GROWS_SECONDS;
		int frame = Math.min(clip.frameCount() - 1, (int) ((elapsed % total) * clip.fps()));

		Font font = Minecraft.getInstance().font;
		Box box = box(graphics.guiWidth(), graphics.guiHeight(), font.lineHeight);
		graphics.blit(
				GuiPipeline.TEXTURED,
				TEXTURE,
				box.x(),
				box.y() + (int) Math.round((1.0 - arrive) * RISE_SHARE * box.height()),
				(float) ((frame % clip.columns()) * clip.frameWidth()),
				(float) ((frame / clip.columns()) * clip.frameHeight()),
				box.width(),
				box.height(),
				clip.frameWidth(),
				clip.frameHeight(),
				textureWidth,
				textureHeight,
				ARGB.white((float) (arrive * leave))
		);

		double nameAlpha = easeOut(nameIn) * leave;
		// The game does not draw text this faint at all.
		if (nameAlpha > 0.1) {
			float fit = Math.min(1f, (graphics.guiWidth() - 8f) / Math.max(1f, font.width(clip.label()) * box.captionScale()));
			float scale = box.captionScale() * fit * (float) (NAME_START_SCALE + (1.0 - NAME_START_SCALE) * easeOutBack(nameIn));
			float halfWidth = font.width(clip.label()) * box.captionScale() * fit / 2f;
			float centerX = Math.max(halfWidth + 4f, Math.min(graphics.guiWidth() - halfWidth - 4f, box.centerX()));
			graphics.pose().pushMatrix();
			graphics.pose().translate(centerX, box.captionY() + box.captionHeight() / 2f);
			graphics.pose().scale(scale, scale);
			graphics.centeredText(font, clip.label(), 0, -font.lineHeight / 2, ARGB.white((float) nameAlpha));
			graphics.pose().popMatrix();
		}
	}
}
