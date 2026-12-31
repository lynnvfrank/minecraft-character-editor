package net.lynnv.dailyintro;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.io.InputStream;
import java.io.Reader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Stream;
import javax.imageio.ImageIO;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The recorded intro clips in {@code config/daily-intro/clips}. Each clip is a folder with
 * {@code sheet.png} (the frames), {@code skin.png} (the outfit it shows) and {@code clip.json},
 * written by the character editor's {@code scripts/export-daily-intros.mjs}.
 */
public final class ClipLibrary {
	/** One clip. Frames run left to right, top to bottom on the sheet; {@code label} is the outfit's name. */
	public record Clip(String name, String label, Path sheet, int frameWidth, int frameHeight, int columns, int frameCount, int fps, int[] skin) {
		public double seconds() {
			return frameCount / (double) fps;
		}
	}

	private static final Logger LOGGER = LoggerFactory.getLogger("dailyintro");
	private static final Gson GSON = new Gson();

	private ClipLibrary() {
	}

	public static List<Clip> load(Path clipsDir) {
		List<Clip> clips = new ArrayList<>();
		if (!Files.isDirectory(clipsDir)) {
			return clips;
		}
		try (Stream<Path> folders = Files.list(clipsDir)) {
			for (Path folder : folders.filter(Files::isDirectory).sorted(Comparator.comparing(Path::toString)).toList()) {
				try {
					clips.add(read(folder));
				} catch (Exception e) {
					LOGGER.warn("Skipping intro clip {}", folder, e);
				}
			}
		} catch (IOException e) {
			LOGGER.warn("Could not list intro clips in {}", clipsDir, e);
		}
		return clips;
	}

	private static Clip read(Path folder) throws IOException {
		JsonObject json;
		try (Reader reader = Files.newBufferedReader(folder.resolve("clip.json"))) {
			json = GSON.fromJson(reader, JsonObject.class);
		}
		Path sheet = folder.resolve("sheet.png");
		if (!Files.isRegularFile(sheet)) {
			throw new IOException("No sheet.png");
		}
		int frameCount = json.get("frameCount").getAsInt();
		int columns = json.get("columns").getAsInt();
		int fps = json.get("fps").getAsInt();
		if (frameCount <= 0 || columns <= 0 || fps <= 0) {
			throw new IOException("Bad clip.json");
		}
		String name = folder.getFileName().toString();
		String label = json.has("label") ? json.get("label").getAsString().trim() : "";
		return new Clip(
				name,
				label.isEmpty() ? name.replace('_', ' ').replace('-', ' ').trim() : label,
				sheet,
				json.get("frameWidth").getAsInt(),
				json.get("frameHeight").getAsInt(),
				columns,
				frameCount,
				fps,
				readSkin(Files.newInputStream(folder.resolve("skin.png")))
		);
	}

	/** Decode a skin PNG to ARGB pixels; closes the stream. */
	public static int[] readSkin(InputStream in) throws IOException {
		try (in) {
			BufferedImage image = ImageIO.read(in);
			if (image == null) {
				throw new IOException("Not an image");
			}
			return image.getRGB(0, 0, image.getWidth(), image.getHeight(), null, 0, image.getWidth());
		}
	}
}
