import { sources } from "./tree_sources.js";
import "./lighting_sources.js";
import "./classic_games.js";
import "./animal_talk.js";
import "./painter_source.js";
import { createColourConfiguration } from "./tree_colour_configuration.js";

const state = JSON.parse(document.getElementById("tree-state").textContent);
const menu = document.getElementById("tree-menu");
const error = document.getElementById("tree-error");
const activeSource = document.getElementById("active-source");
const modeMenu = document.getElementById("source-menu");
const workspace = document.getElementById("source-controls");
const workspaceTitle = document.getElementById("source-controls-title");
const workspaceContent = document.getElementById("source-controls-content");
const screen = document.getElementById("mode-screen");
const screenTitle = document.getElementById("mode-title");
const screenContent = document.getElementById("mode-content");
const back = document.getElementById("tree-back");
const buttons = new Map();
const controls = new Map();
const screens = new Map();
let displayedControls;
let currentScreen;
let selection = 0;
let pending = Promise.resolve();

async function request(path) {
    const response = await fetch(path, {cache: "no-store"});
    const result = await response.json();
    if (!response.ok || result.result !== "ok") {
        throw new Error(result.error || "The tree rejected the request.");
    }
    return result;
}

function enqueue(action) {
    pending = pending.then(async () => {
        error.hidden = true;
        try {
            await action();
        } catch (failure) {
            error.textContent = failure.message || "Could not reach the tree.";
            error.hidden = false;
        }
    });
    return pending;
}

function send(path, onReply) {
    return enqueue(async () => {
        const result = await request(path);
        onReply?.(result);
    });
}

const context = {state, send};

function renderMenu() {
    const sections = new Map();
    for (const source of sources) {
        const group = source.group || "Lighting";
        if (!sections.has(group)) {
            const section = document.createElement("section");
            section.className = "source-section";
            const heading = document.createElement("h2");
            heading.textContent = group;
            const grid = document.createElement("div");
            grid.className = "source-grid";
            section.append(heading, grid);
            modeMenu.append(section);
            sections.set(group, grid);
        }

        const button = document.createElement("button");
        button.className = "source-choice";
        button.type = "button";
        button.textContent = source.label;
        button.dataset.source = source.id;
        if (source.accent) button.style.setProperty("--source-accent", source.accent);
        button.addEventListener("click", () => selectSource(source, button));
        sections.get(group).append(button);
        buttons.set(source.id, button);
    }
}

function buildControls(source) {
    const element = document.createElement("div");
    const presets = new Map();
    if (source.modes?.length) {
        const grid = document.createElement("div");
        grid.className = "preset-grid";
        for (const mode of source.modes) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = mode.label;
            button.addEventListener("click", () => send("/msg/mode?" + encodeURIComponent(mode.id), () => {
                state.mode = mode.id;
                updateMenu();
            }));
            presets.set(mode.id, button);
            grid.append(button);
        }
        element.append(grid);
    }
    if (source.createControls) element.append(source.createControls(context));
    return {element, presets};
}

function updateMenu() {
    const source = sources.find(entry => entry.id === state.source);
    for (const [id, button] of buttons)
        button.setAttribute("aria-pressed", String(id === state.source));

    const preset = source?.modes?.find(mode => mode.id === state.mode);
    activeSource.textContent = source ? source.label + (preset ? " · " + preset.label : "") : "Unknown mode";
    if (!source?.modes?.length && !source?.createControls) {
        workspace.hidden = true;
        return;
    }

    if (!controls.has(source.id)) controls.set(source.id, buildControls(source));
    const {element, presets} = controls.get(source.id);
    if (displayedControls !== source) {
        workspaceTitle.textContent = source.label;
        workspaceContent.replaceChildren(element);
        displayedControls = source;
    }
    for (const [id, button] of presets)
        button.setAttribute("aria-pressed", String(id === state.mode));
    workspace.hidden = false;
}

function openScreen(source, launch) {
    if (!screens.has(source.id)) screens.set(source.id, source.createScreen(context));
    const view = screens.get(source.id);
    screenTitle.textContent = source.label;
    screenContent.replaceChildren(view.element);
    currentScreen = {view, launch};
    menu.hidden = true;
    screen.hidden = false;
    view.setActive?.(true);
    back.focus();
}

back.addEventListener("click", () => {
    if (!currentScreen) return;
    currentScreen.view.setActive?.(false);
    screen.hidden = true;
    menu.hidden = false;
    currentScreen.launch.focus();
    currentScreen = undefined;
});

function selectSource(source, launch) {
    const intent = ++selection;
    enqueue(async () => {
        await request("/source/" + encodeURIComponent(source.id));
        state.source = source.id;
        state.mode = source.modes?.[0]?.id || "";
        updateMenu();
        await source.afterSelect?.({state, request});
        if (intent !== selection) return;
        if (source.page) location.assign(source.page);
        else if (source.createScreen) openScreen(source, launch);
        else if (!workspace.hidden && matchMedia("(max-width: 719px)").matches) {
            workspace.scrollIntoView({block: "nearest"});
        }
    });
}

renderMenu();
updateMenu();
document.getElementById("tree-settings").append(createColourConfiguration(context));
