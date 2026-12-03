// Entry points for Apps Script. Every exported function becomes a top-level
// function in the built Code.js (see scripts/build.mjs).

export function onOpen(): void {
  SpreadsheetApp.getUi()
    .createMenu("Neuronix Metrics")
    .addItem("Open sidebar", "showSidebar")
    .addToUi();
}

export function showSidebar(): void {
  const html = HtmlService.createHtmlOutputFromFile("Sidebar").setTitle("Neuronix Metrics");
  SpreadsheetApp.getUi().showSidebar(html);
}
