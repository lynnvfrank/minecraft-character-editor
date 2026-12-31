package net.lynnv.dailyintro;

import com.mojang.blaze3d.platform.InputConstants;
import net.lynnv.dailyintro.IntroLayout.Box;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.client.input.MouseButtonEvent;
import net.minecraft.network.chat.Component;

/**
 * Move mode: the intro's box is outlined over the game with a clip looping inside it. Drag the
 * box to place it, scroll to resize it. Closing the screen saves the layout.
 */
public final class IntroMoveScreen extends Screen {
	private static final int OUTLINE = 0xFFF0D78C;
	private static final int OUTLINE_DRAGGING = 0xFFFFFFFF;
	private static final double SCROLL_STEP = 0.03;

	private boolean dragging;
	private double grabX;
	private double grabY;
	private boolean startedPreview;

	public IntroMoveScreen() {
		super(Component.literal("Move the Daily Intro"));
	}

	@Override
	protected void init() {
		if (!IntroPlayer.isPlaying() && !DailyIntroClient.clips().isEmpty()) {
			IntroPlayer.play(DailyIntroClient.clips().get(0), true);
			startedPreview = true;
		}
	}

	private Box box() {
		return IntroPlayer.box(this.width, this.height, this.font.lineHeight);
	}

	@Override
	public void extractBackground(GuiGraphicsExtractor graphics) {
	}

	@Override
	public void extractRenderState(GuiGraphicsExtractor graphics) {
		Box box = box();
		graphics.outline(box.x() - 1, box.y() - 1, box.width() + 2, box.bottom() - box.y() + 2, dragging ? OUTLINE_DRAGGING : OUTLINE);
		graphics.centeredText(this.font, "Drag to move  -  scroll to resize  -  R to reset  -  Esc to save", this.width / 2, 6, 0xFFFFFFFF);
		super.extractRenderState(graphics);
	}

	@Override
	public boolean mouseClicked(MouseButtonEvent event, boolean doubled) {
		Box box = box();
		if (event.isLeftMouse() && box.contains(event.x(), event.y())) {
			dragging = true;
			grabX = event.x() - (box.x() + box.width() / 2.0);
			grabY = event.y() - (box.y() + (box.bottom() - box.y()) / 2.0);
			return true;
		}
		return super.mouseClicked(event, doubled);
	}

	@Override
	public boolean mouseDragged(MouseButtonEvent event, double dragX, double dragY) {
		if (!dragging) {
			return super.mouseDragged(event, dragX, dragY);
		}
		IntroPlayer.setLayout(IntroPlayer.layout().movedTo((event.x() - grabX) / this.width, (event.y() - grabY) / this.height));
		return true;
	}

	@Override
	public boolean mouseReleased(MouseButtonEvent event) {
		dragging = false;
		return super.mouseReleased(event);
	}

	@Override
	public boolean mouseScrolled(double mouseX, double mouseY, double scrollX, double scrollY) {
		IntroPlayer.setLayout(IntroPlayer.layout().resized(IntroPlayer.layout().size() + Math.signum(scrollY) * SCROLL_STEP));
		return true;
	}

	@Override
	public boolean keyPressed(KeyEvent event) {
		if (event.key() == InputConstants.KEY_R) {
			IntroPlayer.setLayout(IntroLayout.DEFAULT);
			return true;
		}
		return super.keyPressed(event);
	}

	@Override
	public void removed() {
		IntroPlayer.layout().save(DailyIntroClient.layoutFile());
		if (startedPreview) {
			IntroPlayer.stop();
		}
	}

	@Override
	public boolean isPauseScreen() {
		return false;
	}
}
