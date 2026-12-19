# Security

## How to report a problem

Please report security problems privately: open the **Security** tab of this repository and click
**Report a vulnerability**. Do not open a public issue for them.

Never send your password, your PIN or your `.vault` file. They are not needed to explain a
problem. Use made-up data in examples and screenshots.

This is a personal project. I will read reports and reply when I can, with no promised time.

## What you should know

- All the code was written by Claude, Anthropic's AI. **No human security expert has reviewed
  it.**
- The vault is encrypted with AES-256-GCM, with a key made from your password
  (PBKDF2-SHA256, 600,000 rounds).
- Your password is the protection. Someone who has your backup file can keep guessing it, so use
  a long one.
- The PIN only hides amounts on screen. It does not encrypt anything.
- Two-step unlock (authenticator code) is a second screen lock. The code is checked by the app on
  your device, after the password has decrypted the vault. It does not encrypt anything extra:
  someone with your backup file and your password can get around it by changing the code.
- It cannot protect you from a virus on your device, or from someone using it while the vault is
  open.
- Exported CSV files, printed reports and PDFs are not encrypted.

## Supported version

Only the latest version on the `main` branch.
