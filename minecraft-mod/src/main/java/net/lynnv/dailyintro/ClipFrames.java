package net.lynnv.dailyintro;

import com.mojang.blaze3d.platform.NativeImage;
import java.io.IOException;
import java.nio.file.Files;
import net.lynnv.dailyintro.ClipLibrary.Clip;

/** Where a clip's frames come from: an {@code .intro} file, or the single sheet of an older clip folder. */
final class ClipFrames {
	private ClipFrames() {
	}

	static FrameStream.Source<NativeImage> open(Clip clip) throws IOException {
		return clip.sheetColumns() == 0 ? new Packed(IntroFile.readFrames(clip.file())) : new Sheet(clip, NativeImage.read(Files.readAllBytes(clip.file())));
	}

	private record Packed(byte[][] frames) implements FrameStream.Source<NativeImage> {
		@Override
		public NativeImage unpack(int frame) throws IOException {
			return NativeImage.read(frames[frame]);
		}

		@Override
		public void close() {
		}
	}

	/** An older clip: its whole sheet stays unpacked in memory while it plays, but not on the graphics card. */
	private record Sheet(Clip clip, NativeImage sheet) implements FrameStream.Source<NativeImage> {
		@Override
		public NativeImage unpack(int frame) {
			NativeImage image = new NativeImage(clip.frameWidth(), clip.frameHeight(), false);
			int x = frame % clip.sheetColumns() * clip.frameWidth();
			int y = frame / clip.sheetColumns() * clip.frameHeight();
			sheet.copyRect(image, x, y, 0, 0, clip.frameWidth(), clip.frameHeight(), false, false);
			return image;
		}

		@Override
		public void close() {
			sheet.close();
		}
	}
}
