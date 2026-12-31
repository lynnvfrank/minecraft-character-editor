package net.lynnv.dailyintro;

/**
 * Decides when the intro plays: after the player sleeps through the night. Daily Dress changes
 * the outfit a moment after waking (longer when the skin has to be prepared first), so the
 * watcher waits for the skin to change and only falls back to the current skin if it does not.
 *
 * Pure state machine, fed once per client tick.
 */
public final class WakeWatcher {
	public static final long DAY_TICKS = 24_000;
	/** Waking up later than this in the day is leaving the bed, not a new morning. */
	public static final long MORNING_END = 2_000;
	/** No skin change this long after waking: introduce the outfit already worn. */
	public static final int SAME_OUTFIT_TICKS = 120;
	/** A skin change is still treated as today's outfit this long after waking. */
	public static final int WATCH_TICKS = 900;

	private boolean wasSleeping;
	private String skinAtBedtime;
	private int ticksSinceWake = -1;
	private String introduced;

	/**
	 * @param sleeping the player is in a bed
	 * @param timeOfDay overworld clock time
	 * @param skin what identifies the worn skin right now (its texture address), or null
	 * @return the skin to introduce this tick, or null
	 */
	public String tick(boolean sleeping, long timeOfDay, String skin) {
		String result = null;
		if (sleeping) {
			if (!wasSleeping) {
				skinAtBedtime = skin;
			}
			ticksSinceWake = -1;
		} else if (wasSleeping) {
			boolean morning = Math.floorMod(timeOfDay, DAY_TICKS) < MORNING_END;
			ticksSinceWake = morning ? 0 : -1;
			introduced = null;
		}
		if (!sleeping && ticksSinceWake >= 0) {
			boolean changed = skin != null && !skin.equals(skinAtBedtime);
			boolean waitedEnough = ticksSinceWake >= SAME_OUTFIT_TICKS;
			if (skin != null && !skin.equals(introduced) && (changed || (waitedEnough && introduced == null))) {
				introduced = skin;
				result = skin;
			}
			ticksSinceWake++;
			if (ticksSinceWake > WATCH_TICKS) {
				ticksSinceWake = -1;
			}
		}
		wasSleeping = sleeping;
		return result;
	}
}
