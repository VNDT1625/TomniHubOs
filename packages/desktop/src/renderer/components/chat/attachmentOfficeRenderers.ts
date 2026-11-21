/** Isolated lazy adapters: Office engines are never imported for plain text or image hover. */
export const renderWordQuickView = async (buffer: ArrayBuffer, element: HTMLElement): Promise<void> => {
  const { renderAsync } = await import('docx-preview');
  await renderAsync(buffer, element, undefined, {
    ignoreFonts: true,
    renderAltChunks: false,
    useBase64URL: true,
  });
};

export type PresentationQuickViewRenderer = {
  slideCount: number;
  currentIndex: number;
  renderSingleSlide(index: number): void;
  destroy(): void;
};

export const renderPowerPointQuickView = async (
  buffer: ArrayBuffer,
  element: HTMLElement
): Promise<PresentationQuickViewRenderer> => {
  const { init } = await import('pptx-preview');
    const width = Math.max(240, Math.min(900, element.getBoundingClientRect().width || 860));
  const instance = init(element, { mode: 'slide', width, height: Math.round(width * 9 / 16) });
  try {
    await instance.preview(buffer);
    return instance;
  } catch (error) {
    instance.destroy();
    throw error;
  }
};
