package net.lynnv.dailyintro;

import java.util.List;

/**
 * Recognises which outfit a skin is by comparing its pixels with the skin each clip was recorded
 * from. Skins are ARGB arrays, row by row.
 */
public final class SkinMatcher {
	/** A skin that went through the skin servers may differ by a stray pixel or two. */
	public static final int MAX_DIFFERENT_PIXELS = 24;

	private SkinMatcher() {
	}

	/** Number of pixels that differ. Fully transparent pixels are equal whatever their colour. */
	public static int difference(int[] a, int[] b) {
		if (a.length != b.length) {
			return Integer.MAX_VALUE;
		}
		int different = 0;
		for (int i = 0; i < a.length; i++) {
			boolean clearA = (a[i] >>> 24) == 0;
			boolean clearB = (b[i] >>> 24) == 0;
			if (clearA && clearB) {
				continue;
			}
			if (a[i] != b[i]) {
				different++;
			}
		}
		return different;
	}

	/** Index of the closest candidate within the allowed difference, or -1 when none is close. */
	public static int closest(List<int[]> candidates, int[] skin) {
		int best = -1;
		int bestDifference = MAX_DIFFERENT_PIXELS + 1;
		for (int i = 0; i < candidates.size(); i++) {
			int difference = difference(candidates.get(i), skin);
			if (difference < bestDifference) {
				best = i;
				bestDifference = difference;
			}
		}
		return best;
	}
}
