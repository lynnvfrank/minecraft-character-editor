package net.lynnv.dailyintro;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.Reader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Stream;
import javax.imageio.ImageIO;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The recorded intro clips in {@code config/daily-intro/clips}: {@code .intro} files (see
 * {@link IntroFile}), and folders from before that format with {@code sheet.png} (all frames on
 * one picture), {@code skin.png} and {@code clip.json}. A file wins over a folder of the same name.
 */
public final class ClipLibrary {
	/**
	 * One clip. {@code label} is the outfit's name and {@code skin} its pixels, empty when it belongs
	 * to no outfit. {@code sheetColumns} is 0 for an {@code .intro} file; on an older sheet the frames
	 * run left to right, top to bottom.
	 */
	public record Clip(String name, String label, Path file, int frameWidth, int frameHeight, int sheetColumns, int frameCount, int fps, int[] skin) {
		public double seconds() {
			return frameCount / (double) fps;
		}
	}

	private static final Logger LOGGER = LoggerFactory.getLogger("dailyintro");
	private static final Gson GSON = new Gson();

	private ClipLibrary() {
	}

	public static List<Clip> load(Path clipsDir) {
		if (!Files.isDirectory(clipsDir)) {
			return List.of();
		}
		Map<String, Clip> clips = new TreeMap<>();
		try (Stream<Path> found = Files.list(clipsDir)) {
			List<Path> foldersFirst = found.sorted(Comparator.comparing(path -> !Files.isDirectory(path))).toList();
			for (Path path : foldersFirst) {
				boolean folder = Files.isDirectory(path);
				if (!folder && !path.toString().endsWith(IntroFile.EXTENSION)) {
					continue;
				}
				try {
					Clip clip = folder ? readFolder(path) : readFile(path);
					clips.put(clip.name(), clip);
				} catch (Exception e) {
					LOGGER.warn("Skipping intro clip {}: {}", path, e.toString());
				}
			}
		} catch (IOException e) {
			LOGGER.warn("Could not list intro clips in {}", clipsDir, e);
		}
		return List.copyOf(clips.values());
	}

	private static String labelOr(String label, String name) {
		return label.isEmpty() ? name.replace('_', ' ').replace('-', ' ').trim() : label;
	}

	private static Clip readFile(Path file) throws IOException {
		IntroFile.Header header = IntroFile.readHeader(file);
		String fileName = file.getFileName().toString();
		String name = fileName.substring(0, fileName.length() - IntroFile.EXTENSION.length());
		int[] skin = header.skin() == null ? new int[0] : readSkin(new ByteArrayInputStream(header.skin()));
		return new Clip(name, labelOr(header.label(), name), file, header.width(), header.height(), 0, header.frameCount(), header.fps(), skin);
	}

	private static Clip readFolder(Path folder) throws IOException {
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
				labelOr(label, name),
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
