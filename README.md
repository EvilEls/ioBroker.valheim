# ioBroker.valheim

[English](README.md) · [Deutsch](README.de.md)

Monitor a Valheim dedicated server in ioBroker and send selected events to Mumble through [Mumbot](https://github.com/Mumcord/mumbot). The **Valheim** tab in Admin shows Docker status, game readiness, active and known players, recent events, and the latest log lines. The interface follows the Admin language and is available in English and German.

## Install

**Requirements** · Node.js 20+, js-controller 6.0.11+, Admin 8.3.11+, and a Linux host running the `valheim` container. The host helper uses `/usr/bin/docker` and the local Docker socket at `/var/run/docker.sock`. The sudoers file assumes the adapter runs as the Linux user `iobroker`.

1. In ioBroker Admin, enable Expert Mode and install the adapter from the custom URL `https://github.com/EvilEls/ioBroker.valheim`. Add a Valheim instance if needed.
2. On the Docker host, install the helper from a checkout of this repository. If you already have a checkout, open its directory and skip the clone command.

   ```sh
   git clone https://github.com/EvilEls/ioBroker.valheim.git
   cd ioBroker.valheim

   sudo install -d -m 0755 /usr/local/libexec
   sudo install -o root -g root -m 0755 host/iobroker-valheim-docker /usr/local/libexec/iobroker-valheim-docker
   sudo visudo -cf host/iobroker-valheim.sudoers &&
     sudo install -o root -g root -m 0440 host/iobroker-valheim.sudoers /etc/sudoers.d/iobroker-valheim

   sudo -u iobroker sudo -n /usr/local/libexec/iobroker-valheim-docker status
   ```

3. Open **Valheim** in the Admin sidebar. The status cards show Docker, game readiness, the last save, restart and poll. Use **Events**, **Docker logs** and **Players** to switch views. Each view is searchable, and events can also be filtered by category. The dashboard displays times in your browser's local time zone. Hover over a timestamp to see its original UTC value.

The **Docker logs** toolbar shows the current crossplay join code when Valheim has logged it within the adapter's Docker log window. The adapter also stores it as a string in `valheim.0.info.joinCode`. The code is redacted in the log preview. [Valheim crossplay guide](https://www.valheimgame.com/support/crossplay-faq/)

The helper can read status and logs for the fixed `valheim` container. The adapter writes states directly through ioBroker. If you previously used the standalone reader, stop it before using the same output states here.

### Restart Valheim from Admin

Select **Restart server** in the game server card and confirm the restart. The dialog shows the players detected online. The dashboard waits for a new container start and then for game readiness. The current restart status is also available in `valheim.0.info.restartStatus`.

On an existing installation, update your checkout and repeat both install steps for the helper and the sudoers entry from step 2. Reinstall the adapter from the GitHub URL in Admin. Check the restart permission without starting a restart using `sudo -u iobroker sudo -n -l /usr/local/libexec/iobroker-valheim-docker restart`.

## Configure

### Docker and states

| Setting | Default | What it controls |
|---|---|---|
| Log polling interval | 5 seconds | Time between reads from Docker (1–300 seconds). |
| Log preview | 100 lines | Number of lines shown in Admin (10–250). The optional filter applies only to the preview. |
| Event target | `0_userdata.0.Valheim.lastEvent` | Existing writable string state for the latest event as JSON. |
| Successful save target | `0_userdata.0.Valheim.lastSuccessfulSave` | Existing writable string state for the last successful world save as an ISO UTC timestamp. |

Clear a target to disable that extra write. The adapter always maintains its own states. Each poll reads up to 500 log lines and skips overlapping entries. Historical lines can populate the dashboard and recover active sessions. Mumble posting starts with fresh events.

### Players

Open **Players** to see observed Steam IDs, character names, and last seen times. Add a mapping or import observed players into the editable list. Steam IDs are stored as text. A manual name takes precedence in Mumble messages and appears separately as `displayName` in the event when it differs from the observed `player`. Session matching currently supports Steam logs. If a simultaneous login cannot be matched reliably, the adapter can omit the affected join or leave.

### Mumble

1. Run [Mumbot in webhook mode](https://github.com/Mumcord/mumbot/blob/main/docs/webhook.md) and give its API key and bot user permission to post in the target channels.
2. Save the Mumbot base URL and API key under **Mumble**. For Mumbot on another host, the API must be reachable from the ioBroker host. Use HTTPS for a remote endpoint.
3. Click **Check connection and channels**. Choose a default channel or enter a manual ID such as `1` or `#1`. The test button uses the current channel selection and the saved endpoint credentials.
4. Add a posting rule per event and channel. A blank rule channel uses the default. Set an optional delay and a minimum interval per channel. Enable automatic posting and save.

For example, route **Player joined** to your Valheim channel after 15 seconds and **World save failed** to an admin channel immediately. If the adapter observes the player leaving before the delayed join is sent, it cancels that message. The pending queue lives in memory and clears when the adapter restarts.

To announce a new crossplay code, add an enabled **Crossplay join code changed** posting rule. Leave the channel blank to use the default channel. Repeated log lines with the same code do not trigger another message. On the first poll, a code already in the logs is treated as the baseline unless it differs from a code already stored in ioBroker. A pending notification is discarded when the code is replaced or becomes unavailable.

#### Show the join code in a channel description

1. In [ioBroker.mumble-server](https://github.com/EvilEls/ioBroker.mumble-server), configure the separate Ice write secret and enable **Allow channel description updates**. In version 0.2.2 this setting is called **Allow Valheim to update channel descriptions**.
2. In Valheim's **Mumble** settings, enable **Announce Joincode in channel description**. Select a running Mumble Server instance and the destination channel. Leave the channel field blank to use the default channel ID configured in Valheim.
3. Save. The first detected code is written to the channel description, and later codes update the same entry. **Join code notification language** selects the English or German label.

The Mumble Server adapter reads the channel's existing description and adds a managed line such as **Valheim Crossplay Joincode:** `012345`. The description retains the last detected code when the server stops or the log is unavailable. The enabled switch routes join codes to the description only. Other Mumble posting rules continue to use Mumbot. Turn the switch off to route join code changes through the normal chat posting rule again. Any line already saved in a description can be removed in Mumble.

### Message templates

The **Message templates** tab has editable templates for events and the test message. Defaults are English and use bold names and short event tags. Join code notifications have separate English and German templates. Use **Join code notification language** to select which one is sent. Save your changes to use them for automatic posts. Clear an individual template to use its default again. The test button uses the test template currently in the form and the saved Mumbot credentials.

> **Freya** joined Valheim · `JOIN`  
> **Freya** is back · `RESPAWN`  
> ⚔️ **Drake raid** has started · `RAID`  
> ⚠️ **Valheim** could not save the world · `SAVE FAILED`

> Joincode changed:  
> 🗝️ New Server Joincode: **012345** · `JOINCODE`

> Joincode geändert:  
> 🗝️ Neuer Server-Joincode: **012345** · `JOINCODE`

In the editor, write `**{{player}}** joined Valheim` to make the name bold. Mumbot also supports inline code, lists, and line breaks. [Supported Markdown](https://github.com/Mumcord/mumbot/blob/main/docs/http-api.md#message-format)

| Template | Placeholders |
|---|---|
| Player events | `{{player}}` |
| Raid / random event | `{{eventName}}`, `{{eventId}}` |
| Successful world save | `{{durationMs}}` when reported |
| Server version | `{{version}}`, `{{networkVersion}}` |
| Crossplay join code changed | `{{joinCode}}` |

### Backup completion

The Docker log supplies backup start and recognized failure events. For a completion event, add this marker to the [Valheim Docker image's post-backup hook](https://github.com/community-valheim-tools/valheim-server-docker#event-hooks).

```yaml
POST_BACKUP_HOOK: 'test -e "@BACKUP_FILE@" && echo VALHEIM_IOBROKER_BACKUP_FINISHED'
```

If you already use the hook, append the marker command. The event indicates that the hook ran and the target exists.

## States and events

The **Valheim** dashboard shows the game version from the startup log and the current `lloesche/valheim-server:latest` image from Docker Hub. The game is updated separately through SteamCMD. If the startup banner is outside the available log window on first use, the game version appears after the next logged startup.

Docker Hub data is cached for six hours. The dashboard shows the build tag when available, otherwise a short digest, and keeps the last successful result during an outage.

| Under `valheim.0` | What it contains |
|---|---|
| `info.*` | Docker connection and container status, game readiness, last poll and restart, log preview, and errors. |
| `info.serverVersion`, `info.dockerImageLatest` | Observed game version and Docker Hub image metadata as JSON. |
| `info.joinCode`, `info.lastJoinCodeDescriptionError` | Current crossplay code and the most recent error when updating the channel description. |
| `events.lastEvent`, `events.recent` | Latest structured event and its recent-event preview. |
| `players.observed`, `players.overview` | Observed Steam-ID mappings and the player overview. |
| `world.lastSuccessfulSave` | Timestamp of the latest successful world save. |

`events.lastEvent` and `players.observed` contain JSON text. A player event includes `id`, `type`, `ts`, `player`, and, when matched, `steamId`. Random world events include the game event ID and its name. Successful world-save events can include the save duration.

| Group | Event types |
|---|---|
| Players | `player.joined`, `player.left`, `player.died`, `player.respawned` |
| World | `world.random_event`, `world.saved`, `world.save_failed`, `world.legacy_loaded` |
| Server | `server.version`, `server.ready`, `server.restarted` |
| Backup | `server.backup.started`, `server.backup.finished`, `server.backup.failed` |

The `server.join_code_changed` type is a posting rule for Mumble. Read the current code from `info.joinCode`.

## Troubleshooting

| Symptom | Check |
|---|---|
| Docker status is unavailable | Run the helper's `status` command as `iobroker` (see installation). |
| Docker is running but readiness is unconfirmed | Check the last field of the helper's `status` output. The adapter falls back to startup and spawn messages when the readiness marker is unavailable. |
| The Mumble channel list is empty | Use **Check connection and channels**. Verify the host port, API key, and allowed channels in Mumbot. An in-container `/health` check does not confirm that ioBroker can reach the API. |
| A test message works but automatic posts do not | Check that automatic posting is enabled, the rule matches the event, and the settings are saved. See **Mumbot error** in Admin for delivery errors. |

## Development

Run `npm test` with Node.js 20 or later. Tests use sample logs, a mock ioBroker adapter, and simulated Mumbot HTTP responses.

## License

[MIT](LICENSE)
