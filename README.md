# ioBroker.valheim

An ioBroker adapter for Valheim dedicated server status, player and world events, and optional Mumble notifications.

The adapter reads the local Docker container `valheim`, turns selected messages into structured ioBroker events, and shows recent Docker output in Admin. Posting rules send formatted events through [mumbot](https://github.com/Mumcord/mumbot) to a Mumble channel.

> **Status:** The adapter has been installed in a live ioBroker Admin, where it successfully displayed Docker logs and sent a test message through Mumbot to a Mumble channel. Version 0.1.3 makes the test button use the current form selection and accepts manual channel IDs such as `#1`. The player-event parser has been checked against a real Steam session, and state writes and the Mumbot HTTP exchange have automated tests.

## Features

- Separate status for the Docker container and Valheim readiness.
- English and German Admin interface, following the Admin language setting.
- Configurable log polling and a bounded log preview in Admin.
- Player join, leave, death, and respawn events.
- Steam-ID and character-name mappings with persistent observations and editable overrides.
- Random world events, successful and failed saves, legacy-world load, server version, readiness, restarts, and backup activity.
- Configurable ioBroker target states and Mumble routes by event type, including posting delays and a per-channel minimum gap.

## Installation

The adapter requires Node.js 20 or later, js-controller 6.0.11 or later, and ioBroker Admin 8.3.11 or later. Run the instance on the Linux host that runs the Docker container named `valheim`. The host helper expects rootful Docker at `/var/run/docker.sock` and the Docker CLI at `/usr/bin/docker`.

1. In ioBroker Admin, open the adapter list, switch to Expert mode, and choose installation from a custom URL. Use `https://github.com/EvilEls/ioBroker.valheim`. Add a Valheim instance if Admin has only installed the package.
2. On the Docker host, clone this repository and change into the checkout before installing the two host files. If you already have a checkout, use its directory instead. The sudoers entry assumes the adapter runs as the Linux user `iobroker`.

   ```sh
   git clone https://github.com/EvilEls/ioBroker.valheim.git
   cd ioBroker.valheim
   sudo install -d -m 0755 /usr/local/libexec
   sudo install -o root -g root -m 0755 host/iobroker-valheim-docker /usr/local/libexec/iobroker-valheim-docker
   sudo visudo -cf host/iobroker-valheim.sudoers
   sudo install -o root -g root -m 0440 host/iobroker-valheim.sudoers /etc/sudoers.d/iobroker-valheim
   sudo -u iobroker sudo -n /usr/local/libexec/iobroker-valheim-docker status
   ```

3. Open the **Valheim** tab in Admin. Check the Docker status and recent log lines.

The helper allows only two operations against the fixed `valheim` container. It reads the container and game readiness status and the latest 500 log lines. The adapter writes states through ioBroker directly, so the standalone Python reader and Simple API are unnecessary for this installation. Stop the standalone reader if it already writes to the same target states.

### Upgrading from 0.1.0

Reinstall from the GitHub URL in Admin. Update the installed helper from your checkout so that the adapter can read the image's readiness marker even when the startup message is outside the log window:

```sh
cd ~/ioBroker.valheim
git pull --ff-only
sudo install -o root -g root -m 0755 \
  host/iobroker-valheim-docker /usr/local/libexec/iobroker-valheim-docker
sudo -u iobroker sudo -n /usr/local/libexec/iobroker-valheim-docker status
```

The last field is the game status reported by the Docker image. The default status path is `/var/run/valheim/valheim-server.status`. If it is unavailable or the older helper is still in use, the adapter falls back to known startup and player-spawn messages. The existing sudoers rule still applies. The Valheim container can stay running.

## Configuration

### Docker and states

| Setting | Default | Behavior |
|---|---|---|
| Log polling interval | 5 seconds | Configurable from 1 to 300 seconds. A new event normally arrives on the next poll. |
| Log preview | 100 lines | Configurable from 10 to 250 lines. The optional text filter applies to the preview. |
| Event target | `0_userdata.0.Valheim.lastEvent` | Existing writable string state. Receives the latest recognized event as JSON. |
| Successful save target | `0_userdata.0.Valheim.lastSuccessfulSave` | Existing writable string state. Receives the latest successful save time as an ISO UTC timestamp. |

You can change both target IDs in Admin. Clear a target to disable that extra write. The adapter always maintains its own states. The first polling cycle reconstructs recent sessions from the available log tail. Events from before the adapter started can fill the Admin view and save status. They do not trigger Mumble posts. The adapter reports a recognizable gap if more than 500 log lines arrive between polls and the previous cursor falls out of the tail.

### Players

The **Spieler** settings show observed Steam IDs, character names, and last seen times. Add an entry manually or use the import button to copy observed players into the editable list. Save the settings after editing a Steam ID or character name. IDs are stored as text, and duplicate IDs are rejected.

A manually configured name is used for Mumble messages. The event keeps the observed name in `player` and includes the override in `displayName` when they differ. For simultaneous Steam logins, a unique configured name can help resolve an otherwise ambiguous spawn. If the matching Steam ID remains uncertain, the adapter leaves out the ambiguous join or leave. A death can still be emitted with the character name alone.

### Mumble

Run [mumbot in webhook mode](https://github.com/Mumcord/mumbot/blob/main/docs/webhook.md) and give its API key access to the target channels. In the adapter settings:

1. Enter and save the base URL and API key. The default URL is `http://127.0.0.1:8080`. Use HTTPS for a remote endpoint.
2. Click **Check connection and channels** to test the saved endpoint without posting. If Mumbot runs in a container on another machine, its API port must be reachable from the ioBroker host. An in-container `/health` check alone only verifies the bot locally.
3. Select the default channel from Mumbot, or use the manual channel ID field to override the selection (for example `1` or `#1`). The test button uses the channel currently shown in the form and the saved Mumbot credentials. Save to use the selection for automatic posting.
4. Add a row for each event and channel you want to notify. Leave the channel blank to use the default. Set an optional delay per row and a minimum interval between messages to each channel.
5. Enable automatic posting.

For example, set `player.joined` to a 15-second delay in the Valheim channel and route `world.save_failed` to an admin channel immediately. A delayed join is cancelled when the adapter observes its matching leave before sending. Allow for the polling interval when setting that delay. Failed POST requests are shown under **Mumble** in the dashboard. The pending queue lives in memory and is cleared when the adapter restarts.

### Backup completion

The ordinary Docker log records when an archive begins and can show recognizable backup errors. To report completion with the Docker image’s post-backup hook, add this under the Valheim container’s `environment` on your next planned Compose change:

```yaml
POST_BACKUP_HOOK: 'test -e "@BACKUP_FILE@" && echo VALHEIM_IOBROKER_BACKUP_FINISHED'
```

If you already use this hook, append the marker to the existing command. This signals that the hook ran and the target exists. See the [Docker image’s event hooks](https://github.com/community-valheim-tools/valheim-server-docker#event-hooks).

## Automatically created object structure

```text
valheim.0
├── info
│   ├── connection, containerRunning, containerStatus, gameReady
│   ├── lastPoll, lastRestart
│   ├── lastError, configurationError, lastMumbleError
│   └── recentLogs
├── events
│   ├── lastEvent
│   └── recent
├── players
│   ├── observed
│   └── overview
└── world
    └── lastSuccessfulSave
```

`events.lastEvent` and `players.observed` are JSON strings. A player event can look like this:

```json
{
  "id": "c0ae4f37-488b-4062-90e6-e1a31116c07e",
  "type": "player.joined",
  "player": "Freya",
  "steamId": "<Steam ID>",
  "source": "valheim",
  "ts": "2026-01-01T10:00:00.000000000Z"
}
```

| Events | Types |
|---|---|
| Players | `player.joined`, `player.left`, `player.died`, `player.respawned` |
| World | `world.random_event`, `world.saved`, `world.save_failed`, `world.legacy_loaded` |
| Server | `server.version`, `server.ready`, `server.restarted` |
| Backup | `server.backup.started`, `server.backup.finished`, `server.backup.failed` |

Random events include `eventId` and `eventName`. An unknown ID is preserved. Save durations and network versions are included when the matching log line reports them. Player correlation currently targets the Steam log format.

## Implementation overview

- `main.js` manages polling, Admin messages, ioBroker state writes, and the posting queue.
- `lib/docker.js` reads Docker snapshots and avoids replaying overlapping log lines.
- `lib/events.js` parses the server output and tracks player sessions.
- `lib/mumble.js` implements the authenticated webhook calls and posting rules.
- `admin/jsonConfig.json` and `admin/jsonTab.json` define the settings and dashboard.
- `host/` contains the Linux helper and its narrow sudoers rule.

## Development

Run `npm test` with Node.js 20 or later. Tests use sample log lines, a mock ioBroker Adapter, and simulated Mumbot HTTP responses. No live credentials are needed.

## License

[MIT](LICENSE)
