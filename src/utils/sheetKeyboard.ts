export interface SheetKeyboardLayoutInput {
  windowHeight: number;
  insetTop: number;
  insetBottom: number;
  keyboardHeight: number;
  topGap?: number;
  baseBottomPadding?: number;
  keyboardBottomPadding?: number;
  maxHeightRatio?: number;
  maxScrollHeight?: number;
  headerAllowance?: number;
  /** True when a native KeyboardAvoidingView (e.g. iOS Modal) already pads by keyboardHeight. */
  handledByKeyboardAvoidingView?: boolean;
}

export interface SheetKeyboardLayout {
  keyboardOpen: boolean;
  backdropPaddingBottom: number;
  sheetPaddingBottom: number;
  sheetMaxHeight: number;
  scrollMaxHeight: number;
}

/**
 * Compute bottom-sheet lift and max-height bounds so the sheet, active input,
 * and action buttons remain visible above the on-screen keyboard on iOS and Android.
 */
export function computeSheetKeyboardLayout(input: SheetKeyboardLayoutInput): SheetKeyboardLayout {
  const topGap = input.topGap ?? 12;
  const baseBottomPadding = input.baseBottomPadding ?? 28;
  const keyboardBottomPadding = input.keyboardBottomPadding ?? 16;
  const maxHeightRatio = input.maxHeightRatio ?? 1;
  const maxScrollHeight = input.maxScrollHeight ?? 640;
  const headerAllowance = input.headerAllowance ?? 120;

  const keyboardHeight = Number.isFinite(input.keyboardHeight) ? Math.max(0, input.keyboardHeight) : 0;
  const keyboardOpen = keyboardHeight > 0;
  const insetTop = Math.max(0, input.insetTop);
  const insetBottom = Math.max(0, input.insetBottom);
  const windowHeight = Math.max(240, input.windowHeight);

  const availableHeight = Math.max(
    200,
    windowHeight - insetTop - keyboardHeight - topGap,
  );
  const ratioCap = maxHeightRatio < 1
    ? Math.max(200, Math.round(windowHeight * maxHeightRatio))
    : availableHeight;
  const sheetMaxHeight = Math.min(availableHeight, ratioCap);
  const sheetPaddingBottom = keyboardOpen ? keyboardBottomPadding : baseBottomPadding + insetBottom;
  const scrollMaxHeight = Math.max(
    120,
    Math.min(maxScrollHeight, sheetMaxHeight - headerAllowance),
  );

  return {
    keyboardOpen,
    backdropPaddingBottom: input.handledByKeyboardAvoidingView ? 0 : keyboardHeight,
    sheetPaddingBottom,
    sheetMaxHeight,
    scrollMaxHeight,
  };
}
