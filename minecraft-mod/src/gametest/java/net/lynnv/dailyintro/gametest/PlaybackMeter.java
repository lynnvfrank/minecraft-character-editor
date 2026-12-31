package net.lynnv.dailyintro.gametest;

import com.sun.management.OperatingSystemMXBean;
import java.lang.management.ManagementFactory;
import net.fabricmc.fabric.api.client.gametest.v1.context.ClientGameTestContext;
import net.fabricmc.fabric.api.client.rendering.v1.hud.HudElementRegistry;
import net.lynnv.dailyintro.ClipLibrary.Clip;
import net.lynnv.dailyintro.IntroPlayer;
import net.minecraft.resources.Identifier;

/** Measures what playing a clip costs: memory the game holds, and pauses between drawn frames. */
@SuppressWarnings("UnstableApiUsage")
final class PlaybackMeter {
	private static final double MB = 1024.0 * 1024.0;
	private static volatile long lastFrame;
	private static volatile long longestGap;
	private static volatile int frames;

	private PlaybackMeter() {
	}

	static void install() {
		HudElementRegistry.addLast(Identifier.fromNamespaceAndPath("dailyintro-gametest", "meter"), graphics -> {
			long now = System.nanoTime();
			if (lastFrame != 0) {
				longestGap = Math.max(longestGap, now - lastFrame);
			}
			lastFrame = now;
			frames++;
		});
	}

	private static double committedMb() {
		return ((OperatingSystemMXBean) ManagementFactory.getOperatingSystemMXBean()).getCommittedVirtualMemorySize() / MB;
	}

	private static void restart() {
		longestGap = 0;
		lastFrame = 0;
		frames = 0;
	}

	/** Play a clip to its end and print one line of numbers, beside the same time with no clip. */
	static void measure(ClientGameTestContext context, Clip clip) {
		System.gc();
		context.waitTicks(20);
		restart();
		context.waitTicks(60);
		double idleGap = longestGap / 1e6;
		double before = committedMb();
		double peak = before;
		restart();
		long asked = System.nanoTime();
		context.runOnClient(client -> IntroPlayer.play(clip));
		context.waitFor(client -> IntroPlayer.isPlaying(), 200);
		double startedMs = (System.nanoTime() - asked) / 1e6;
		while (context.computeOnClient(client -> IntroPlayer.isPlaying())) {
			peak = Math.max(peak, committedMb());
			context.waitTicks(1);
		}
		System.out.printf(
				"[meter] %s: memory +%.0f MB, starts after %.0f ms, longest pause %.1f ms (idle %.1f ms), %d frames drawn in %.1f s%n",
				clip.name(), peak - before, startedMs, longestGap / 1e6, idleGap, frames, (System.nanoTime() - asked) / 1e9);
	}
}
