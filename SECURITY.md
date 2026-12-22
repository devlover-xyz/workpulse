# Security policy

WorkPulse stores time, activity and screenshots of people at work, so we take security reports
seriously.

## Reporting a vulnerability

Please **do not open a public issue**. Report it privately through
[GitHub security advisories](https://github.com/amanahcodeworks/workpulse/security/advisories/new),
with the steps to reproduce it and the version (Docker image tag or git commit).

We aim to answer within a week, and to release a fix before the details are made public.

## Supported versions

Only the latest release and the `main` branch receive security fixes.

## Running WorkPulse safely

- Set a long random `JWT_SECRET` and keep it private.
- Serve the server over HTTPS only.
- Back up the database and the data volume, and protect the backups: they contain screenshots.
- Keep the update signing key (`~/.config/workpulse/update_signing_key`) private and backed up.
