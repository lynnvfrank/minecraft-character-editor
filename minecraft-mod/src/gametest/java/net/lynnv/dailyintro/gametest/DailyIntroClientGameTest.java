package net.lynnv.dailyintro.gametest;

import java.util.List;
import net.fabricmc.fabric.api.client.gametest.v1.FabricClientGameTest;
import net.fabricmc.fabric.api.client.gametest.v1.context.ClientGameTestContext;
import net.fabricmc.fabric.api.client.gametest.v1.context.TestSingleplayerContext;
import net.lynnv.dailyintro.ClipLibrary.Clip;
import net.lynnv.dailyintro.DailyIntroClient;
import net.lynnv.dailyintro.IntroMoveScreen;
import net.lynnv.dailyintro.IntroPlayer;

/**
 * Screenshots of a clip playing on the HUD. Needs at least one clip in
 * {@code build/test-clips}. Also prints what playing costs. Run with {@code ./gradlew runClientGameTest}.
 */
@SuppressWarnings("UnstableApiUsage")
public class DailyIntroClientGameTest implements FabricClientGameTest {
	@Override
	public void runTest(ClientGameTestContext context) {
		PlaybackMeter.install();
		try (TestSingleplayerContext world = context.worldBuilder().create()) {
			world.getConnection().waitForChunksRender();
			world.getServer().runCommand("time set 1000");
			context.waitTicks(120);

			List<Clip> clips = context.computeOnClient(client -> DailyIntroClient.reload());
			if (clips.isEmpty()) {
				throw new AssertionError("No intro clips in " + DailyIntroClient.clipsDir());
			}
			for (int round = 0; round < 3; round++) {
				for (Clip clip : clips) {
					PlaybackMeter.measure(context, clip);
				}
			}
			context.runOnClient(client -> IntroPlayer.play(clips.get(0)));
			context.waitFor(client -> IntroPlayer.isPlaying(), 200);
			context.waitTicks(8);
			context.takeScreenshot("intro-fading-in");
			context.waitTicks(16);
			context.takeScreenshot("intro-name-growing");
			context.waitTicks(40);
			context.takeScreenshot("intro-3s");
			context.waitTicks((int) (clips.get(0).seconds() * 20));
			if (context.computeOnClient(client -> IntroPlayer.isPlaying())) {
				throw new AssertionError("The intro did not end");
			}
			context.takeScreenshot("intro-ended");

			context.runOnClient(client -> client.setScreenAndShow(new IntroMoveScreen()));
			context.waitFor(client -> IntroPlayer.isPlaying(), 200);
			context.waitTicks(10);
			context.takeScreenshot("move-mode");
			context.runOnClient(client -> client.setScreenAndShow(null));
			if (context.computeOnClient(client -> IntroPlayer.isPlaying())) {
				throw new AssertionError("Leaving move mode did not stop the preview");
			}
		}
	}
}
