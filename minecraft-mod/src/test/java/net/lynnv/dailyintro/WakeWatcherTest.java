package net.lynnv.dailyintro;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.util.List;
import org.junit.jupiter.api.Test;

class WakeWatcherTest {
	private static final long NIGHT = 18_000;
	private static final long MORNING = 24_010;

	private static void sleep(WakeWatcher watcher, String skin) {
		for (int i = 0; i < 100; i++) {
			assertNull(watcher.tick(true, NIGHT, skin));
		}
	}

	@Test
	void introducesTheNewOutfitAsSoonAsTheSkinChanges() {
		WakeWatcher watcher = new WakeWatcher();
		assertNull(watcher.tick(false, NIGHT, "old"));
		sleep(watcher, "old");
		assertNull(watcher.tick(false, MORNING, "old"));
		assertNull(watcher.tick(false, MORNING + 1, "old"));
		assertEquals("new", watcher.tick(false, MORNING + 2, "new"));
		assertNull(watcher.tick(false, MORNING + 3, "new"));
	}

	@Test
	void introducesTheSameOutfitWhenNothingChanges() {
		WakeWatcher watcher = new WakeWatcher();
		sleep(watcher, "old");
		String played = null;
		int playedAt = -1;
		for (int i = 0; i <= WakeWatcher.WATCH_TICKS + 50; i++) {
			String result = watcher.tick(false, MORNING + i, "old");
			if (result != null) {
				assertNull(played);
				played = result;
				playedAt = i;
			}
		}
		assertEquals("old", played);
		assertEquals(WakeWatcher.SAME_OUTFIT_TICKS, playedAt);
	}

	@Test
	void aLateOutfitStillGetsItsIntro() {
		WakeWatcher watcher = new WakeWatcher();
		sleep(watcher, "old");
		for (int i = 0; i < WakeWatcher.SAME_OUTFIT_TICKS; i++) {
			assertNull(watcher.tick(false, MORNING + i, "old"));
		}
		assertEquals("old", watcher.tick(false, MORNING + 200, "old"));
		assertEquals("new", watcher.tick(false, MORNING + 300, "new"));
	}

	@Test
	void leavingTheBedAtNightDoesNothing() {
		WakeWatcher watcher = new WakeWatcher();
		sleep(watcher, "old");
		for (int i = 0; i < 400; i++) {
			assertNull(watcher.tick(false, NIGHT + i, i > 5 ? "new" : "old"));
		}
	}

	@Test
	void aSkinChangeLongAfterWakingIsNotAnIntro() {
		WakeWatcher watcher = new WakeWatcher();
		sleep(watcher, null);
		for (int i = 0; i <= WakeWatcher.WATCH_TICKS + 5; i++) {
			assertNull(watcher.tick(false, MORNING + i, null));
		}
		assertNull(watcher.tick(false, MORNING + 2000, "new"));
	}

	@Test
	void theBoxStaysOnScreenAndKeepsTheFrameShape() {
		IntroLayout.Box box = IntroLayout.DEFAULT.box(854, 480, 400, 600, 9);
		assertEquals(288, box.height());
		assertEquals(192, box.width());
		assertEquals(Math.round(854 * 0.2f), box.centerX());
		assertEquals(box.y() + box.height() + 4, box.captionY());

		IntroLayout.Box corner = new IntroLayout(-3, 7, 5).box(854, 480, 400, 600, 9);
		assertEquals(0, corner.x());
		assertEquals(480, corner.bottom());
		assertEquals((int) Math.round(480 * IntroLayout.MAX_SIZE), corner.height());
	}

	@Test
	void matchesTheClosestSkinAndIgnoresHiddenPixels() {
		int[] red = {0xFFFF0000, 0x00123456, 0xFF00FF00, 0xFF0000FF};
		int[] redFromServer = {0xFFFF0000, 0x00000000, 0xFF00FF00, 0xFF0000FF};
		int[] other = new int[4];
		assertEquals(0, SkinMatcher.difference(red, redFromServer));
		assertEquals(1, SkinMatcher.closest(List.of(other, red), redFromServer));
		int[] far = new int[4096];
		int[] skin = new int[4096];
		java.util.Arrays.fill(skin, 0xFFFFFFFF);
		assertEquals(-1, SkinMatcher.closest(List.of(far), skin));
		assertEquals(-1, SkinMatcher.closest(List.of(new int[2048]), skin));
	}
}
