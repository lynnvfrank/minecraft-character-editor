package net.lynnv.dailyintro;

import java.util.ArrayDeque;

/**
 * Unpacks a clip's frames on its own thread, a few ahead of the one being shown, so only a handful
 * exist at any time. The game takes the newest frame that is due and never waits: when unpacking
 * falls behind, frames are skipped and the clip stays in time.
 *
 * Positions count up without end; a looping clip starts over every {@code frameCount} positions.
 */
public final class FrameStream<T extends AutoCloseable> implements AutoCloseable {
	/** Unpacks single frames; used by one thread at a time and closed after the last use. */
	public interface Source<T> extends AutoCloseable {
		T unpack(int frame) throws Exception;

		@Override
		void close();
	}

	private record Ready<T>(long position, T image) {
	}

	/** Frames kept unpacked ahead of the shown one: a quarter of a second at 16 frames a second. */
	static final int AHEAD = 4;

	private final Source<T> source;
	private final int frameCount;
	private final boolean loop;
	private final ArrayDeque<Ready<T>> ready = new ArrayDeque<>();
	private long next;
	private boolean closed;
	private Exception failure;

	/** Starts unpacking from {@code first} on; the stream closes {@code source} when it ends. */
	public FrameStream(Source<T> source, int frameCount, boolean loop, long first) {
		this.source = source;
		this.frameCount = frameCount;
		this.loop = loop;
		this.next = first;
		Thread.ofPlatform().daemon().name("daily-intro-frames").start(this::run);
	}

	/** The newest unpacked frame due by {@code position}, or null when the shown one stays. The caller closes it. */
	public synchronized T take(long position) {
		T newest = null;
		while (!ready.isEmpty() && ready.peek().position() <= position) {
			discard(newest);
			newest = ready.poll().image();
		}
		next = Math.max(next, position + (newest == null ? 0 : 1));
		notifyAll();
		return newest;
	}

	/** What stopped the stream early, or null. */
	public synchronized Exception failure() {
		return failure;
	}

	@Override
	public synchronized void close() {
		closed = true;
		ready.forEach(frame -> discard(frame.image()));
		ready.clear();
		notifyAll();
	}

	private void run() {
		try (source) {
			for (long position = awaitTurn(); position >= 0; position = awaitTurn()) {
				offer(position, source.unpack((int) (position % frameCount)));
			}
		} catch (Exception e) {
			synchronized (this) {
				failure = e;
			}
		}
	}

	/** Wait until another frame is wanted; -1 when there will be none. */
	private synchronized long awaitTurn() throws InterruptedException {
		while (!closed && ready.size() >= AHEAD) {
			wait();
		}
		return closed || (!loop && next >= frameCount) ? -1 : next++;
	}

	private synchronized void offer(long position, T image) {
		if (closed) {
			discard(image);
		} else {
			ready.add(new Ready<>(position, image));
		}
	}

	private static void discard(AutoCloseable image) {
		if (image == null) {
			return;
		}
		try {
			image.close();
		} catch (Exception e) {
			throw new IllegalStateException(e);
		}
	}
}
