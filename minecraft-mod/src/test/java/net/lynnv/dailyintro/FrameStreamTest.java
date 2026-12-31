package net.lynnv.dailyintro;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.Test;

class FrameStreamTest {
	private final AtomicInteger open = new AtomicInteger();
	private final AtomicInteger mostOpen = new AtomicInteger();
	private final AtomicInteger unpacked = new AtomicInteger();
	private final AtomicBoolean sourceClosed = new AtomicBoolean();

	private record Image(int frame, AtomicInteger open) implements AutoCloseable {
		@Override
		public void close() {
			open.decrementAndGet();
		}
	}

	private FrameStream<Image> stream(int count, boolean loop, int failAt) {
		return new FrameStream<>(new FrameStream.Source<>() {
			@Override
			public Image unpack(int frame) {
				if (frame == failAt) {
					throw new IllegalStateException("broken frame");
				}
				unpacked.incrementAndGet();
				mostOpen.accumulateAndGet(open.incrementAndGet(), Math::max);
				return new Image(frame, open);
			}

			@Override
			public void close() {
				sourceClosed.set(true);
			}
		}, count, loop, 0);
	}

	private static void await(BooleanSupplier done) throws InterruptedException {
		long giveUp = System.nanoTime() + 5_000_000_000L;
		while (!done.getAsBoolean()) {
			assertTrue(System.nanoTime() < giveUp, "timed out");
			Thread.sleep(1);
		}
	}

	private static Image awaitFrame(FrameStream<Image> stream, long position) throws InterruptedException {
		Image[] got = new Image[1];
		await(() -> (got[0] = stream.take(position)) != null);
		return got[0];
	}

	@Test
	void showsEveryFrameInOrderAndHoldsOnlyAFew() throws Exception {
		try (FrameStream<Image> stream = stream(50, false, -1)) {
			for (int i = 0; i < 50; i++) {
				try (Image image = awaitFrame(stream, i)) {
					assertEquals(i, image.frame());
				}
				assertNull(stream.take(i), "the same frame is not handed out twice");
			}
			await(sourceClosed::get);
		}
		assertEquals(0, open.get());
		assertTrue(mostOpen.get() <= FrameStream.AHEAD + 2, "held " + mostOpen.get());
	}

	@Test
	void skipsAheadWhenTheGameFallsBehind() throws Exception {
		try (FrameStream<Image> stream = stream(1000, false, -1)) {
			await(() -> unpacked.get() >= FrameStream.AHEAD);
			Image late = stream.take(900);
			assertNotNull(late);
			late.close();
			try (Image image = awaitFrame(stream, 901)) {
				assertEquals(901, image.frame());
			}
			assertTrue(unpacked.get() < 20, "unpacked " + unpacked.get());
		}
	}

	@Test
	void aLoopStartsOver() throws Exception {
		try (FrameStream<Image> stream = stream(3, true, -1)) {
			for (int i = 0; i < 10; i++) {
				try (Image image = awaitFrame(stream, i)) {
					assertEquals(i % 3, image.frame());
				}
			}
		}
	}

	@Test
	void closingEarlyFreesEverything() throws Exception {
		FrameStream<Image> stream = stream(1000, true, -1);
		await(() -> unpacked.get() >= FrameStream.AHEAD);
		stream.close();
		await(sourceClosed::get);
		assertEquals(0, open.get());
		assertNull(stream.take(5000));
	}

	@Test
	void aBrokenFrameIsReported() throws Exception {
		try (FrameStream<Image> stream = stream(10, false, 2)) {
			await(() -> stream.failure() != null);
			assertTrue(sourceClosed.get());
		}
		assertEquals(0, open.get());
	}
}
