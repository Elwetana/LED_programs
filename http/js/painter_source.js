import { controlMarkup, registerSources } from "./tree_sources.js";

registerSources({
    id: "paint", label: "LED Painter", group: "Tools", accent: "#e8c981",
    createControls: () => controlMarkup(`
        <a class="control-link" href="/game2023.html" target="_blank" rel="noopener">Open the editor</a>`)
});
