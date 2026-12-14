import "./iro.min.js";
import { controlMarkup, registerSources } from "./tree_sources.js";

function colourCode(value) {
    const hex = value.trim().replace(/^#/, "");
    return /^[0-9a-f]{6}$/i.test(hex) ? hex.toUpperCase() : "";
}

function createColourControls({state, send}) {
    const panel = controlMarkup(`
        <form class="mode-form">
            <div class="colour-wheel"></div>
            <label>Hex colour <input name="colour" type="text" spellcheck="false" maxlength="7" required></label>
            <button type="submit">Set colour</button>
        </form>`);
    const input = panel.elements.colour;
    input.value = "#" + (colourCode(state.color) || "FFFFFF");
    const picker = new window.iro.ColorPicker(panel.querySelector(".colour-wheel"), {
        color: input.value,
        width: 172,
        layoutDirection: "horizontal",
        layout: [{component: window.iro.ui.Wheel}, {component: window.iro.ui.Box}]
    });
    picker.on("color:change", colour => {
        input.value = colour.hexString.toUpperCase();
        input.setCustomValidity("");
    });
    input.addEventListener("input", () => {
        input.setCustomValidity("");
        const hex = colourCode(input.value);
        if (hex) picker.color.hexString = "#" + hex;
    });
    panel.addEventListener("submit", event => {
        event.preventDefault();
        const hex = colourCode(input.value);
        if (!hex) {
            input.setCustomValidity("Enter a six-digit hex colour.");
            input.reportValidity();
            return;
        }
        send("/msg/color?" + hex, () => { state.color = "#" + hex; });
    });
    return panel;
}

function createMorseControls({send}) {
    const panel = controlMarkup(`
        <form class="mode-form">
            <label>Message <input name="message" type="text" placeholder="Vložte text" required></label>
            <button type="submit">Send message</button>
        </form>`);
    panel.addEventListener("submit", event => {
        event.preventDefault();
        const text = panel.elements.message.value.trim();
        if (text) send("/msg/text?" + encodeURIComponent(text));
    });
    return panel;
}

function createChristmasControls({send}) {
    const panel = controlMarkup(`
        <form class="mode-form">
            <label>Debug number <input name="number" type="number" value="0" required></label>
            <button type="submit">Set number</button>
        </form>`);
    const input = panel.elements.number;
    panel.addEventListener("submit", event => {
        event.preventDefault();
        const number = input.valueAsNumber;
        send("/msg/debug?" + number, () => { input.value = number + 1; });
    });
    return panel;
}

registerSources(
    {id: "embers", label: "Fire", accent: "#f28a63"},
    {id: "perlin", label: "Sky", accent: "#85b8f5"},
    {id: "color", label: "Colour", accent: "#ebb3e1", createControls: createColourControls,
        afterSelect: ({state, request}) => request("/msg/color?" + (colourCode(state.color) || "FFFFFF"))},
    {id: "chaser", label: "Chaser", accent: "#a9d8a1"},
    {id: "morse", label: "Morse", accent: "#f5cf7a", createControls: createMorseControls, modes: [
        {id: "scroll", label: "Morse scroll"}, {id: "text", label: "Text scroll"},
        {id: "blink", label: "Morse blink"}, {id: "cycle", label: "Cycle"}
    ]},
    {id: "xmas", label: "Christmas", accent: "#e99191", createControls: createChristmasControls, modes: [
        {id: "glitter", label: "Glitter"}, {id: "snowflakes", label: "Snowflakes"},
        {id: "icicles", label: "Icicles"}, {id: "glitter2", label: "Ursula Glitter"},
        {id: "gradient", label: "Gradient"}, {id: "joy_pattern", label: "Joy"},
        {id: "fireworks", label: "Fireworks"}, {id: "gradient2", label: "Cool gradient"},
        {id: "sledges", label: "Sledges"}, {id: "valeria", label: "Valerie"},
        {id: "random", label: "Random"}, {id: "debug", label: "Debug"}
    ]},
    {id: "disco", label: "Music", accent: "#c5a6ec", modes: [
        {id: "line", label: "Line In (3.5 mm)"},
        {id: "digital", label: "Digital"},
        {id: "auto", label: "Auto"}
    ]},
    {id: "off", label: "Off", accent: "#89988d"}
);
