# Security policy

## Reporting a vulnerability

Please report security problems **privately**, not in a public issue, pull
request or discussion.

- **On GitHub**: open the repository's **Security** tab and choose
  **Report a vulnerability** (GitHub's private vulnerability reporting).
- **Otherwise**: write to **[CONTACT TO BE ADDED BY THE PROJECT OWNER]**.

Please include:

- what is affected (a file, service, app or command) and the commit you
  tested;
- how to reproduce it, step by step, ideally in the simulator
  (`./phoenix run ...`);
- what an attacker could do with it, as far as you know.

We aim to acknowledge your report promptly, keep you informed while we
work on a fix, and credit you in the fix's notes if you would like to be
named.
Please give us a reasonable time to fix the problem before you disclose it
publicly.

## What is in scope

Phoenix is pre-release (it runs in a desktop simulator; no device image has
shipped yet), so fixes go to the `main` branch. Reports are welcome about
anything in this repository, in particular:

- the web app runtime (`runtime/`) and its bus permission checks, which
  decide what a web page may call;
- the device services (`services/`), such as the device lock
  (`services/systemmanager`), the OAuth key store (`services/oauth`) and
  the terminal's PTY service (`services/pty`);
- the apps that keep secrets: Passwords, Authenticator and the account
  sign-ins (their threat model is in
  [docs/SECURITY-APPS.md](docs/SECURITY-APPS.md));
- the signed catalogs and feeds: the Marketplace catalog, system updates
  and the driver catalog (`server/`);
- the image layer (`meta-phoenix/`).

Problems in the original Open webOS apps and frameworks (`third_party/`)
are in scope too, as Phoenix ships them; their fixes go through the
compatibility overlay (`compat/`).

Out of scope: problems in webOS OSE, Qt or Chromium themselves (please
report those upstream; tell us too if Phoenix needs to act), and the
simulator's deliberately simulated services, which are not a security
boundary on your computer beyond what [docs/SIM-PARITY.md](docs/SIM-PARITY.md)
describes.
