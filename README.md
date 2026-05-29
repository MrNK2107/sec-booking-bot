# SEC Booking Bot

A local automation tool that monitors the Saveetha learner event booking page and books a target event immediately when it becomes available. Built with Node.js and Playwright.

## Setup

1. Copy `.env.example` to `.env` and configure your settings:
   ```bash
   cp .env.example .env
   ```
2. Edit the `targets.json` file in the root directory to define the list of events you want to book. For example:
   ```json
   [
     {
       "event": "Reep test",
       "time": "10 a.m.",
       "venue": "1851",
       "purpose": "Academic requirement"
     }
   ]
   ```
   *Note: If you leave the `time` or `venue` field empty, the bot will book the event regardless of its start time or location.*

## Usage

Start the bot:
```bash
node src/index.js
```
or 
```bash
npm start
```

### First Run (Manual Login)
On the very first run, the bot will open a non-headless browser window. You must manually log in. Once you navigate to the booking page, the bot will detect it, save your session (in `storage/session.json`), and begin the automated scanning process. Subsequent runs will use the saved session.

### Stop the Bot
Press `Ctrl+C` in your terminal to stop the bot at any time.

## Safety Warning
- Do **not** bypass login, CAPTCHA or access controls.
- Do **not** decrease the `CHECK_INTERVAL_MS` too low to avoid hammering the server.
- The bot logs are saved in the `logs/` directory. Check `logs/bot.log` or error screenshots if something goes wrong.
