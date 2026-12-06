import { controlMarkup } from "./tree_sources.js";

export function createColourConfiguration({send}) {
    const panel = controlMarkup(`
        <form class="colour-config">
            <div class="colour-config-actions">
                <button type="button" class="load-colours">Load colours</button>
                <button type="submit" disabled>Save colours</button>
            </div>
            <div class="config-palette"></div>
            <p class="config-result" role="status" hidden></p>
        </form>`);
    const load = panel.querySelector(".load-colours");
    const save = panel.querySelector("[type=submit]");
    const palette = panel.querySelector(".config-palette");
    const status = panel.querySelector(".config-result");

    load.addEventListener("click", () => send("/config", data => {
        palette.replaceChildren();
        for (const [source, colours] of Object.entries(data)) {
            if (source === "result") continue;
            const group = document.createElement("fieldset");
            const heading = document.createElement("legend");
            heading.textContent = source;
            group.append(heading);
            for (const [index, item] of Object.entries(colours)) {
                const name = item.comment || "Colour " + index;
                const row = document.createElement("div");
                row.className = "config-swatch";
                const label = document.createElement("label");
                const picker = document.createElement("input");
                picker.type = "color";
                picker.value = "#" + item.color.slice(2);
                picker.setAttribute("aria-label", name + " colour picker");
                const hex = document.createElement("input");
                hex.type = "text";
                hex.name = source + "__" + index;
                hex.value = picker.value.slice(1).toUpperCase();
                hex.pattern = "#?[0-9a-fA-F]{6}";
                hex.maxLength = 7;
                hex.spellcheck = false;
                hex.required = true;
                label.append(name, hex);
                row.append(picker, label);
                group.append(row);
                picker.addEventListener("input", () => { hex.value = picker.value.slice(1).toUpperCase(); });
                hex.addEventListener("input", () => {
                    if (hex.validity.valid) picker.value = "#" + hex.value.replace(/^#/, "");
                });
            }
            palette.append(group);
        }
        save.disabled = !palette.querySelector("input");
        status.hidden = true;
    }));

    panel.addEventListener("submit", event => {
        event.preventDefault();
        const values = Array.from(palette.querySelectorAll("input[name]"),
            input => input.name + "=" + input.value.replace(/^#/, ""));
        if (!values.length) return;
        send("/config?" + values.join("&") + "&", () => {
            status.textContent = "Colours saved.";
            status.hidden = false;
        });
    });

    return panel;
}
