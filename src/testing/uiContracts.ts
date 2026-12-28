export type MainViewKey = 'want' | 'home' | 'scan' | 'library' | 'profile';

export const uiContracts = {
  navTabTestId: (view: MainViewKey) => `nav-tab-${view}`,
  scannerCaptureTestId: 'scanner-capture-btn',
  scannerTypeIsbnTestId: 'scanner-type-isbn-btn',
  scannerManualInputTestId: 'scanner-manual-input',
  scannerManualSubmitTestId: 'scanner-manual-submit-btn',
  scannerFileInputTestId: 'scanner-file-input',
  isbnBarcodeFallbackTestId: 'isbn-barcode-fallback',
  isbnBarcodeInputTestId: 'isbn-barcode-input',
  isbnBarcodeSubmitTestId: 'isbn-barcode-submit',
} as const;
