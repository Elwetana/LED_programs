import { controlMarkup, registerSources } from "./tree_sources.js";

function createGameControls({send}) {
    const panel = controlMarkup(`
        <div>
            <form class="mode-form">
                <label>Game command <input name="command" type="text" required></label>
                <button type="submit">Send message</button>
            </form>
            <a class="control-link" href="/game2022.html" target="_blank" rel="noopener">Game instructions</a>
        </div>`);
    const form = panel.querySelector("form");
    form.addEventListener("submit", event => {
        event.preventDefault();
        const command = form.elements.command.value.trim();
        if (command) send("/msg/" + encodeURI(command));
    });
    return panel;
}

registerSources(
    {id: "game", label: "Game", group: "Games", accent: "#e7b77e", createControls: createGameControls, modes: [
        {id: "heslo", label: "Level 1"}, {id: "Na konci duhy", label: "Level 2"},
        {id: "Najdete poklad", label: "Level 3"}, {id: "a duha roste", label: "Level 4"}
    ]},
    {id: "rad_game", label: "Rhythm & Dance", group: "Games", accent: "#df9acb", createControls: createGameControls},
    {id: "m3_game", label: "Bezumed", group: "Games", accent: "#a99ff2", createControls: createGameControls}
);
