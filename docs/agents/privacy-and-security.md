# Privacy and security

Read before changing masking, model calls, tracing, server configuration, or anything that handles messages.

- Mask user input before model calls, and mask output before display, tracing, or experiment export. Traces may contain only masked synthetic text.
- The masking patterns (card numbers, emails, formatted US SSNs) are not full PII detection. Don't describe them as such.
- Keep `.env`, keys, raw conversation logs, and `reports/` out of Git.
- Keep the `provider.data_collection=deny` OpenRouter routing option on every assistant and judge request. It limits provider selection; don't describe it as a zero-retention guarantee.
- Local Studio binds to loopback only. Hosted API routes require authentication.
