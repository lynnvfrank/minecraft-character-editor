package net.lynnv.dailyintro;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class IntroFileTest {
	@TempDir
	Path dir;
	private final Map<String, byte[]> entries = new LinkedHashMap<>();

	@BeforeEach
	void goodClip() throws IOException {
		json("intro-clip/1", 40, 60, 16, 2);
		entries.put("frames/0000.png", png(40, 60));
		entries.put("frames/0001.png", png(40, 60));
		entries.put("skin.png", png(64, 64));
	}

	private void json(String format, int width, int height, int fps, int count) {
		String json = "{\"format\":\"%s\",\"label\":\" Sorbet \",\"width\":%d,\"height\":%d,\"fps\":%d,\"frameCount\":%d,\"later\":{\"a\":1}}";
		entries.put("intro.json", json.formatted(format, width, height, fps, count).getBytes(StandardCharsets.UTF_8));
	}

	private static byte[] png(int width, int height) throws IOException {
		ByteArrayOutputStream out = new ByteArrayOutputStream();
		ImageIO.write(new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB), "png", out);
		return out.toByteArray();
	}

	private Path write(String name) throws IOException {
		Path file = dir.resolve(name);
		try (ZipOutputStream zip = new ZipOutputStream(Files.newOutputStream(file))) {
			for (Map.Entry<String, byte[]> entry : entries.entrySet()) {
				zip.putNextEntry(new ZipEntry(entry.getKey()));
				zip.write(entry.getValue());
			}
		}
		return file;
	}

	private void refused(String why) throws IOException {
		Path file = write("bad.intro");
		IOException error = assertThrows(IOException.class, () -> IntroFile.readFrames(file));
		assertTrue(error.getMessage().contains(why), error.getMessage());
	}

	@Test
	void readsAClipAndIgnoresFieldsItDoesNotKnow() throws IOException {
		Path file = write("good.intro");
		IntroFile.Header header = IntroFile.readHeader(file);
		assertEquals("Sorbet", header.label());
		assertEquals(List.of(40, 60, 16, 2), List.of(header.width(), header.height(), header.fps(), header.frameCount()));
		assertEquals(2, IntroFile.readFrames(file).length);
	}

	@Test
	void refusesWhatItCannotPlaySafely() throws IOException {
		json("intro-clip/2", 40, 60, 16, 2);
		refused("Unknown format");
		json("intro-clip/1", 40, 60, 16, 3);
		refused("No frames/0002.png");
		json("intro-clip/1", 40, 60, 0, 2);
		refused("fps");
		json("intro-clip/1", 90000, 60, 16, 2);
		refused("width");
		json("intro-clip/1", 40, 60, 16, 2);
		entries.put("frames/0001.png", png(400, 60));
		refused("frames/0001.png is not 40x60");
		entries.put("frames/0001.png", "not a picture, just some words".getBytes(StandardCharsets.UTF_8));
		refused("not a PNG");
		entries.put("skin.png", png(1024, 64));
		refused("skin.png is too large");
		entries.put("intro.json", "[broken".getBytes(StandardCharsets.UTF_8));
		refused("not valid JSON");
		entries.put("intro.json", new byte[100_000]);
		refused("intro.json is too large");
	}

	@Test
	void theLibraryTakesFilesAndOlderFoldersAndSkipsBrokenOnes() throws IOException {
		write("sorbet.intro");
		entries.remove("skin.png");
		write("anyone.intro");
		entries.remove("intro.json");
		write("broken.intro");
		for (String name : List.of("sorbet", "older")) {
			Path folder = Files.createDirectory(dir.resolve(name));
			Files.write(folder.resolve("sheet.png"), png(80, 60));
			Files.write(folder.resolve("skin.png"), png(64, 64));
			Files.writeString(folder.resolve("clip.json"), "{\"frameWidth\":40,\"frameHeight\":60,\"columns\":2,\"frameCount\":2,\"fps\":16,\"label\":\"Old\"}");
		}
		List<ClipLibrary.Clip> clips = ClipLibrary.load(dir);
		assertEquals(List.of("anyone", "older", "sorbet"), clips.stream().map(ClipLibrary.Clip::name).toList());
		assertEquals(List.of(0, 2, 0), clips.stream().map(ClipLibrary.Clip::sheetColumns).toList());
		assertEquals(0, clips.get(0).skin().length);
		assertEquals(64 * 64, clips.get(2).skin().length);
	}
}
