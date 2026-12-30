# Friction Pay

A clean, minimal GitHub Pages ticker showing your live daily pay across the workday, with a **Base Only** vs. **Base + RSU** toggle and automatic `RDDT` stock price updates.

## How It Works

- **Private & Local**: All settings (salary, days off, RSU shares, share price override, and shift hours) are stored locally in your browser's `localStorage` — nothing is ever sent to a server.
- **First-Visit Setup**: New visitors start with generic defaults (`$100,000` base salary, `20` days off/year, `0` RSUs) and are prompted in **Settings** to enter their own numbers.
- **RSU Cliff Gravity**: Supports quarterly vests (**Feb 20, May 20, Aug 20, Nov 20**) with three valuation models: **Cliff Gravity** (`Next Quarterly Vest ÷ Workdays Remaining`), **Weighted Ramp**, and **Flat Daily**.
- **Days Off Before Vest**: Subtracts planned holidays/PTO before your next vest date and automatically resets to `0` once that vest date passes.

## Automatic `RDDT` Stock Price Updates

The included GitHub Actions workflow (`.github/workflows/update-stock.yml`) automatically fetches the latest `RDDT` share price twice each weekday (around market open and market close, plus manual trigger via **Actions → Update RDDT Stock Price → Run workflow**) and updates `stock-price.js` and `stock-price.json`.

You can also enter any custom share price override inside **Settings**.
