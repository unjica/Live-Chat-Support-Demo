# Production deployment and verification, 28 November 2026

PR #18 was marked ready for review and merged to `main` at 01:09:48 UTC. Both CI jobs, validation and Docker Compose smoke, passed on the reviewed head and the merge commit `18914b759576be06e8c426bc4a504fb92911c64a`. [Pull request](https://github.com/unjica/Live-Chat-Support-Demo/pull/18) · [PR checks](https://github.com/unjica/Live-Chat-Support-Demo/actions/runs/46091024270) · [Merge CI](https://github.com/unjica/Live-Chat-Support-Demo/actions/runs/46091691995)

| Component | Result |
| --- | --- |
| Railway `live-chat / production / backend-v2` | Deployment `62d0e573-9bb2-4190-b630-330f28fe918d` succeeded. Prisma reported no pending migrations. |
| Vercel `unjicas-projects/live-chat-support-demo` | Deployment `dpl_6d1uDyfCJHhppYtu2Eb9bokq83r4` was ready and promoted to the public domain after the backend health check passed. |

The Railway watch rules skipped the GitHub-triggered and first manual upload. The successful manual upload used verified merge sources and a temporary marker in the watched directory. The marker was confined to the deployment archive. The frontend was built from the merge commit before that marker was added. [Railway deployment](https://railway.com/project/17ed2826-8de2-4272-97d3-fabad379b37c/service/f42ac2f4-a0ec-466f-84b5-5cd681a7a57f?id=62d0e573-9bb2-4190-b630-330f28fe918d) · [Vercel deployment](https://vercel.com/unjicas-projects/live-chat-support-demo/6d1uDyfCJHhppYtu2Eb9bokq83r4)

## Production verification

- HTTPS returned 200 for `/`, `/visitor`, and `/admin`. Railway returned `{"status":"ok"}` from its database-backed health endpoint. The public JavaScript bundle used the expected API endpoint and passed the server-secret scan.
- A visitor and an operator exchanged messages in two isolated Chromium browser contexts against the public domain.
- `mark_read` rejected a sequence the operator socket had not been offered. An acknowledged sequence below the offered maximum was persisted and broadcast as-is. The ACK contained only read-state metadata.
- After a forced connection interruption in both browsers, each recovered 106 missed messages in order without duplicates or reloading. A subsequent live message synchronized its read marker.
- A fresh history load displayed the latest 50 messages in each interface. Two older pages reconstructed the exact 109-message sequence, with no duplicates and no further page offered.

The synthetic conversation and its 109 messages were removed after verification. The earlier loopback performance evidence remains under its original revision. [Production transcript](production-verification-2026-11-28.txt) · [Live application](https://live-chat.tacko.io)
