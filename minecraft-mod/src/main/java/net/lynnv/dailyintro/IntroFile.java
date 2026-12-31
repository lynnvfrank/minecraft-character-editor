package net.lynnv.dailyintro;

import com.google.gson.Gson;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParseException;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * Reads {@code .intro} files (docs/intro-clip-format.md): a zip with {@code intro.json}, one PNG
 * per frame in {@code frames/} and an optional {@code skin.png}. Files may come from anyone, so
 * every size is checked before anything is unpacked, and nothing is written to disk.
 */
public final class IntroFile {
	public static final String EXTENSION = ".intro";
	public static final int MAX_FRAME_SIDE = 2048;
	public static final int MAX_FRAMES = 1800;
	public static final int MAX_FPS = 60;
	private static final int MAX_JSON_BYTES = 64 * 1024;
	private static final int MAX_SKIN_BYTES = 1024 * 1024;
	private static final int MAX_SKIN_SIDE = 512;
	private static final long MAX_FRAMES_BYTES = 256L * 1024 * 1024;
	private static final int MAX_LABEL_LENGTH = 80;
	private static final long PNG_SIGNATURE = 0x89504E470D0A1A0AL;
	private static final Gson GSON = new Gson();

	/** What {@code intro.json} says, and the packed skin or null. */
	public record Header(String label, int width, int height, int fps, int frameCount, byte[] skin) {
	}

	private IntroFile() {
	}

	/** Read everything but the frames. */
	public static Header readHeader(Path file) throws IOException {
		try (ZipFile zip = new ZipFile(file.toFile())) {
			return header(zip);
		}
	}

	/** Read the frames, still packed as PNGs. The file is closed again before this returns. */
	public static byte[][] readFrames(Path file) throws IOException {
		try (ZipFile zip = new ZipFile(file.toFile())) {
			Header header = header(zip);
			byte[][] frames = new byte[header.frameCount()][];
			long left = MAX_FRAMES_BYTES;
			for (int i = 0; i < frames.length; i++) {
				String name = String.format(Locale.ROOT, "frames/%04d.png", i);
				frames[i] = read(zip, name, (int) left);
				left -= frames[i].length;
				ByteBuffer size = pngSize(frames[i], name);
				if (size.getInt() != header.width() || size.getInt() != header.height()) {
					throw new IOException(name + " is not " + header.width() + "x" + header.height());
				}
			}
			return frames;
		}
	}

	private static Header header(ZipFile zip) throws IOException {
		JsonObject json;
		try {
			json = GSON.fromJson(new String(read(zip, "intro.json", MAX_JSON_BYTES), StandardCharsets.UTF_8), JsonObject.class);
		} catch (JsonParseException e) {
			throw new IOException("intro.json is not valid JSON", e);
		}
		if (json == null) {
			throw new IOException("intro.json is empty");
		}
		String format = text(json, "format");
		if (!format.equals("intro-clip/1")) {
			throw new IOException("Unknown format \"" + format + "\"");
		}
		byte[] skin = null;
		if (zip.getEntry("skin.png") != null) {
			skin = read(zip, "skin.png", MAX_SKIN_BYTES);
			ByteBuffer size = pngSize(skin, "skin.png");
			if (outside(size.getInt(), MAX_SKIN_SIDE) || outside(size.getInt(), MAX_SKIN_SIDE)) {
				throw new IOException("skin.png is too large");
			}
		}
		String label = text(json, "label").trim();
		return new Header(
				label.length() > MAX_LABEL_LENGTH ? label.substring(0, MAX_LABEL_LENGTH) : label,
				number(json, "width", MAX_FRAME_SIDE),
				number(json, "height", MAX_FRAME_SIDE),
				number(json, "fps", MAX_FPS),
				number(json, "frameCount", MAX_FRAMES),
				skin
		);
	}

	private static String text(JsonObject json, String key) {
		JsonElement value = json.get(key);
		return value != null && value.isJsonPrimitive() ? value.getAsString() : "";
	}

	private static int number(JsonObject json, String key, int max) throws IOException {
		int value;
		try {
			value = Integer.parseInt(text(json, key));
		} catch (NumberFormatException e) {
			throw new IOException("intro.json needs a whole number for " + key, e);
		}
		if (outside(value, max)) {
			throw new IOException(key + " must be from 1 to " + max);
		}
		return value;
	}

	private static boolean outside(int value, int max) {
		return value < 1 || value > max;
	}

	private static byte[] read(ZipFile zip, String name, int limit) throws IOException {
		ZipEntry entry = zip.getEntry(name);
		if (entry == null) {
			throw new IOException("No " + name);
		}
		try (InputStream in = zip.getInputStream(entry)) {
			byte[] bytes = in.readNBytes(limit);
			if (in.read() >= 0) {
				throw new IOException(name + " is too large");
			}
			return bytes;
		}
	}

	/** The PNG's width and height, as its header states them, before any of it is unpacked. */
	private static ByteBuffer pngSize(byte[] png, String name) throws IOException {
		if (png.length < 24 || ByteBuffer.wrap(png).getLong() != PNG_SIGNATURE) {
			throw new IOException(name + " is not a PNG");
		}
		return ByteBuffer.wrap(png, 16, 8);
	}
}
