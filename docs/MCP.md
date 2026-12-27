# Connecting Claude (MCP)

The editor has a built-in [Model Context Protocol](https://modelcontextprotocol.io) server. With it, Claude Code, Claude Desktop or any other MCP client can work in the project you have open: read and change the scene, write scripts and shaders, check them, press Play, look at the viewport and the console, and build the game.

## Turn it on

1. Open a project.
2. Choose **Help > Connect Claude (MCP)…** and switch the server on.
3. Copy one of the two snippets from the dialog.

**Claude Code**: run the copied line in a terminal. It looks like this:

```sh
claude mcp add babylonunity -- "C:\Path\To\babylonunity-studio.exe" --mcp-stdio
```

**Claude Desktop**: paste the copied block into `claude_desktop_config.json` (Settings > Developer > Edit Config) and restart Claude Desktop:

```json
{ "mcpServers": { "babylonunity": { "command": "C:\\Path\\To\\babylonunity-studio.exe", "args": ["--mcp-stdio"] } } }
```

The editor must be running with a project open while Claude works. If it isn't, each tool answers with a sentence that says so.

## What Claude can do

| Area | Tools |
|---|---|
| Files | `list_files`, `read_file`, `write_file`, `edit_file`, `create_folder`, `rename_path`, `delete_path`, `search_files` |
| Checks and builds | `check_project`, `get_scripting_reference`, `build_game` |
| Scene | `get_scene`, `get_entities`, `create_entity`, `update_entity`, `delete_entities`, `duplicate_entities`, `instantiate_prefab`, `set_environment`, `select_entities`, `open_scene` |
| Editor | `get_editor_state`, `save_all`, `undo`, `redo`, `set_play_state`, `get_console`, `screenshot`, `open_tool_window`, `viewport_input` |
| Streets | `get_streets`, `create_street`, `update_streets`, `delete_streets`, `generate_buildings` |

- Scene changes appear in the editor at once, and each one is a single undo step. Nothing is written to the scene file until `save_all` (or you press Ctrl+S).
- File tools write to disk directly. `delete_path` moves things to the recycle bin, and `rename_path` updates references, exactly as in the Project panel.
- Scene tools are refused while Play is running.
- `build_game` makes a web folder, a desktop program or a dedicated server for [network games](NETWORKING.md) (`web`, `desktop`, `server`).
- `create_entity` and `update_entity` take every component, `network` included. Scripts connect the players; the number of players of a test is chosen beside the Play button.
- Every call is listed in the Console as "Claude: <tool>".

## Safety

- The server is off until you switch it on, and it only listens on this computer (`127.0.0.1`).
- Every request needs a secret token, which the editor creates and keeps in its settings folder. Web pages are refused even with the token's port known. **New token** in the dialog locks out everything that used the old one.
- Tools are confined to the open project folder. The exception is `build_game`, which can write a build to a folder you name.
- Claude can write scripts and press Play, and scripts run inside the editor. Treat a connected assistant like a collaborator with write access to the project.

## Other MCP clients

Clients that speak Streamable HTTP can connect directly to `http://127.0.0.1:<port>/mcp` with the header `Authorization: Bearer <token>`; the dialog shows both. The default port is 39217.

For automated tests, `STUDIO_MCP_CONFIG` names an alternative `mcp.json` (`{ "enabled": true, "port": 39391, "token": "<64 hex characters>" }`), for the editor and for `--mcp-stdio`. `tests/e2e/mcp.mjs` uses it.
