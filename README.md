# Ansible Playground

A browser-only, simulated Ansible lab for live presentations. One controller, five RHEL workers,
drag-and-drop inventories, ad hoc commands, `ansible-doc`, and playbooks/roles that run with
animated connections. Nothing touches a real server: every attendee gets their own sandbox in the browser.

## Run locally

```bash
npm install
npm run dev        # http://localhost:5173
```

## Share with the audience

`npm run build` produces a static site in `dist/`. Upload it to GitHub Pages, Netlify, or any static
host and put the URL or a QR code on a slide. (Your localhost isn't reachable from attendees' laptops.)

## Presenter tips

- **Lesson bar** (bottom left): 14 steps that map to the talk. Click a command chip to type and run it.
- **Speed** (top right): use Slow while narrating a playbook run, Fast/Instant when repeating.
- **A− / A+**: scale everything for the projector.
- **Reset lab**: puts every worker and the inventory back to the starting state. State persists in
  localStorage, so a page refresh does not lose progress.
- **Ctrl+C** stops a run, **Ctrl+L** clears, **Tab** completes, **Up/Down** recalls history.
- Click a host card to inspect it live (services, users, packages, files); double-click or `>_` to SSH in.

## Built-in story

| Host | Starting state |
|---|---|
| web1 | Clean RHEL 9.4, but ex-employee `dave` still has an account |
| web2 | nginx installed by hand but stopped (drift) |
| web3 | Clean RHEL 9.4 |
| db1 | chrony already running, `dave` still present |
| legacy1 | CentOS 7, **unreachable** (shows failure handling) |

`site.yml` applies the roles `common` (packages, chrony, motd), `users` (devops group, alice/bob/carol
with SSH keys and sudo, removes dave) to all hosts, and `nginx` to `[webservers]`.

## Editing the scenario

- Playbooks, roles and templates: `src/sim/labfs.ts`. This is real YAML that the simulator parses and runs.
- Hosts and their starting drift: `src/sim/initial.ts`
- Lesson steps: `src/lessons.ts`
- Module behavior: `src/sim/modules.ts`. Worker shell commands: `src/sim/shell.ts`
