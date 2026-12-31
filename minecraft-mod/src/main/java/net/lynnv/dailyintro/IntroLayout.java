package net.lynnv.dailyintro;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import java.io.Reader;
import java.io.Writer;
import java.nio.file.Files;
import java.nio.file.Path;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Where the intro sits on screen, as shares of the screen so it survives a window or GUI-scale
 * change. The box holds the dancer with the outfit's name underneath. Saved in
 * {@code config/daily-intro/layout.json}.
 *
 * @param centerX middle of the box across the screen, 0 (left) to 1 (right)
 * @param centerY middle of the box down the screen, 0 (top) to 1 (bottom)
 * @param size height of the dancer as a share of the screen height
 */
public record IntroLayout(double centerX, double centerY, double size) {
	/** The dancer's rectangle and the name's line, in GUI pixels. */
	public record Box(int x, int y, int width, int height, int captionY, int captionHeight, float captionScale) {
		public int centerX() {
			return x + width / 2;
		}

		public int bottom() {
			return captionY + captionHeight;
		}

		public boolean contains(double px, double py) {
			return px >= x && px < x + width && py >= y && py < bottom();
		}
	}

	public static final IntroLayout DEFAULT = new IntroLayout(0.2, 0.5, 0.6);
	public static final double MIN_SIZE = 0.2;
	public static final double MAX_SIZE = 0.9;
	private static final int CAPTION_GAP = 4;
	/** Dancer height, in GUI pixels, at which the name is drawn at the font's own size. */
	private static final float CAPTION_BASE_HEIGHT = 170f;

	private static final Logger LOGGER = LoggerFactory.getLogger("dailyintro");
	private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();

	public IntroLayout {
		size = clamp(Double.isFinite(size) ? size : DEFAULT.size, MIN_SIZE, MAX_SIZE);
		centerX = clamp(Double.isFinite(centerX) ? centerX : DEFAULT.centerX, 0, 1);
		centerY = clamp(Double.isFinite(centerY) ? centerY : DEFAULT.centerY, 0, 1);
	}

	/** The box on a screen of the given size, pushed back inside the screen if it would stick out. */
	public Box box(int screenWidth, int screenHeight, int frameWidth, int frameHeight, int lineHeight) {
		int height = (int) Math.round(screenHeight * size);
		int width = Math.round(height * frameWidth / (float) frameHeight);
		float captionScale = (float) clamp(height / CAPTION_BASE_HEIGHT, 1, 3);
		int captionHeight = Math.round(lineHeight * captionScale);
		int total = height + CAPTION_GAP + captionHeight;
		int x = (int) clamp(Math.round(screenWidth * centerX - width / 2.0), 0, Math.max(0, screenWidth - width));
		int y = (int) clamp(Math.round(screenHeight * centerY - total / 2.0), 0, Math.max(0, screenHeight - total));
		return new Box(x, y, width, height, y + height + CAPTION_GAP, captionHeight, captionScale);
	}

	public IntroLayout movedTo(double newCenterX, double newCenterY) {
		return new IntroLayout(newCenterX, newCenterY, size);
	}

	public IntroLayout resized(double newSize) {
		return new IntroLayout(centerX, centerY, newSize);
	}

	public static IntroLayout load(Path file) {
		if (!Files.isRegularFile(file)) {
			return DEFAULT;
		}
		try (Reader reader = Files.newBufferedReader(file)) {
			IntroLayout layout = GSON.fromJson(reader, IntroLayout.class);
			return layout == null ? DEFAULT : new IntroLayout(layout.centerX, layout.centerY, layout.size);
		} catch (Exception e) {
			LOGGER.warn("Daily Intro: could not read {}", file, e);
			return DEFAULT;
		}
	}

	public void save(Path file) {
		try {
			Files.createDirectories(file.getParent());
			try (Writer writer = Files.newBufferedWriter(file)) {
				GSON.toJson(this, writer);
			}
		} catch (Exception e) {
			LOGGER.warn("Daily Intro: could not save {}", file, e);
		}
	}

	private static double clamp(double value, double low, double high) {
		return Math.max(low, Math.min(high, value));
	}
}
