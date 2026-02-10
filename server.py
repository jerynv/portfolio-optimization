from flask import Flask, jsonify, request
from flask_cors import CORS
import yfinance as yf

app = Flask(__name__)
CORS(app)


@app.route("/api/history")
def history():
    ticker = request.args.get("ticker", "").strip().upper()
    start = request.args.get("start", "").strip()
    end = request.args.get("end", "").strip()
    interval = request.args.get("interval", "1d").strip()

    if not ticker:
        return jsonify({"error": "Missing ticker parameter"}), 400

    if interval not in ("1d", "1mo"):
        return jsonify({"error": "Interval must be '1d' or '1mo'"}), 400

    try:
        tk = yf.Ticker(ticker)

        kwargs = {"interval": interval, "auto_adjust": True}
        if start:
            kwargs["start"] = start
            kwargs["end"] = end if end else None
        else:
            kwargs["period"] = "max"

        df = tk.history(**kwargs)

        if df.empty:
            return jsonify({"error": f"No data found for {ticker}"}), 404

        rows = []
        for date, row in df.iterrows():
            rows.append({
                "date": date.strftime("%Y-%m-%d"),
                "adjClose": round(row["Close"], 2),
            })

        return jsonify({"ticker": ticker, "data": rows})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


if __name__ == "__main__":
    app.run(port=5001, debug=True)
