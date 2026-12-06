export const sources = [];

// A source can supply createControls(context) for the menu or createScreen(context) for its own screen.
export function registerSources(...definitions) {
    sources.push(...definitions);
}

export function controlMarkup(markup) {
    const template = document.createElement("template");
    template.innerHTML = markup.trim();
    return template.content.firstElementChild;
}

export function loadStylesheet(path, base) {
    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = new URL(path, base).href;
    document.head.append(stylesheet);
}
