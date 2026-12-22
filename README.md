# Money Vault

A private money tracker that runs in your browser. Your data is encrypted on your own device.
No account, no server, no tracking.

## How this was made

All the code was written by Claude, Anthropic's AI. The idea, the decisions and the testing are
mine. I did not write the code myself.

## Screenshots

All numbers and names below are made up.

![Overview](screenshots/overview.png)

![Budgets, goals, lent and borrowed](screenshots/budgets-goals.png)

![Monthly report](screenshots/report.png)

| Lock screen | Phone |
|---|---|
| <img src="screenshots/lock.png" width="520" alt="Lock screen"> | <img src="screenshots/phone.png" width="220" alt="Phone view"> |

## What it does

- Accounts, money in, money out and transfers, in your currency
- Scheduled payments, budgets, savings goals, money lent and borrowed
- Monthly and yearly reports, printable
- Amounts hidden on opening, shown with a PIN
- Encrypted backup files you keep yourself
- Optional two-step unlock with an authenticator app (a second screen lock)
- Type one line such as "paid 30 cash for taxi" (English or French) and the form fills itself

## How to use it

1. Click **Code**, then **Download ZIP**, and unzip it.
2. Double-click `index.html`. It opens in your browser (Chrome or Edge is best).
3. Choose a password and start. The full guide is in [GUIDE.txt](GUIDE.txt).

If you forget your password, nobody can recover your data. Not even me.

## Privacy and security

- The vault is encrypted with AES-256-GCM. The key comes from your password
  (PBKDF2-SHA256, 600,000 rounds), using the browser's own cryptography.
- Your money data is never sent anywhere. The app itself calls out in two cases only: **Convert** asks
  open.er-api.com for an exchange rate, and, only if you set it up with your own EmailJS keys,
  an alert email after three wrong PINs.
- **No human security expert has reviewed this app.** Use it at your own risk, keep backups,
  and use a long password.
- The PIN only hides amounts on screen. Your password is what protects the data.

## Support

[Support: ask for help, report a bug or suggest an idea](https://docs.google.com/forms/d/e/1FAIpQLSeeVULaJye1FRSffpbTX2n8JGhH7mQegcDjyj3gHah8Uv9ebg/viewform) (a Google Form, no account needed). The same link is in the app under **Settings**. Security problems go through [SECURITY.md](SECURITY.md) instead.

## Tests

With Node 20 or newer: `node --test`

## License

MIT with the Commons Clause: free to use, change and share, not to sell. See [LICENSE](LICENSE).
The 3D graphics use three.js (MIT, Copyright 2010-2021 three.js authors).
