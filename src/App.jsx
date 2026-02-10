import { useState, useMemo, useCallback } from "react";
import "./App.css";

const ROWS_OPTIONS = [15, 25, 50, 100];

async function fetchTickerData(ticker, start, end, interval) {
    const params = new URLSearchParams({ ticker, interval });
    if (start) params.set("start", start);
    if (end) params.set("end", end);

    const res = await fetch(`/api/history?${params}`);
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || `Failed to fetch ${ticker}`);

    return json.data.map((row) => ({
        date: row.date,
        ticker: json.ticker,
        adjClose: row.adjClose,
    }));
}

// Find the latest "earliest date" across all tickers and clamp everything to it
function clampToShortest(allData) {
    const byTicker = {};
    for (const row of allData) {
        if (!byTicker[row.ticker]) byTicker[row.ticker] = [];
        byTicker[row.ticker].push(row);
    }

    const tickers = Object.keys(byTicker);
    if (tickers.length <= 1) return allData;

    // Find the latest start date among all tickers
    let clampDate = "0000-00-00";
    for (const tk of tickers) {
        const dates = byTicker[tk].map((r) => r.date).sort();
        if (dates[0] > clampDate) clampDate = dates[0];
    }

    return allData.filter((row) => row.date >= clampDate);
}

function App() {
    const [input, setInput] = useState("");
    const [tickers, setTickers] = useState([]);
    const [rawData, setRawData] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(25);
    const [sortCol, setSortCol] = useState("date");
    const [sortDir, setSortDir] = useState("desc");
    const [startDate, setStartDate] = useState("");
    const [endDate, setEndDate] = useState("");
    const [interval, setInterval] = useState("1d");

    // Clamp data so all tickers share the same date range
    const data = useMemo(() => clampToShortest(rawData), [rawData]);

    const clampInfo = useMemo(() => {
        if (rawData.length === 0) return null;
        const byTicker = {};
        for (const row of rawData) {
            if (!byTicker[row.ticker]) byTicker[row.ticker] = [];
            byTicker[row.ticker].push(row);
        }
        const tickers = Object.keys(byTicker);
        if (tickers.length <= 1) return null;

        let clampDate = "0000-00-00";
        let clampTicker = "";
        for (const tk of tickers) {
            const earliest = byTicker[tk].map((r) => r.date).sort()[0];
            if (earliest > clampDate) {
                clampDate = earliest;
                clampTicker = tk;
            }
        }
        const removedCount = rawData.length - data.length;
        if (removedCount === 0) return null;
        return { clampDate, clampTicker, removedCount };
    }, [rawData, data]);

    const addTicker = useCallback(async () => {
        const ticker = input.trim().toUpperCase();
        if (!ticker || tickers.includes(ticker)) {
            setInput("");
            return;
        }

        setLoading(true);
        setError("");
        try {
            const newData = await fetchTickerData(ticker, startDate, endDate, interval);
            if (newData.length === 0) throw new Error(`No historical data for ${ticker}`);
            setTickers((prev) => [...prev, ticker]);
            setRawData((prev) => [...prev, ...newData]);
            setPage(1);
        } catch (e) {
            setError(e.message);
        } finally {
            setLoading(false);
            setInput("");
        }
    }, [input, tickers, startDate, endDate, interval]);

    const removeTicker = useCallback((ticker) => {
        setTickers((prev) => prev.filter((t) => t !== ticker));
        setRawData((prev) => prev.filter((row) => row.ticker !== ticker));
        setPage(1);
    }, []);

    const refetchAll = useCallback(async () => {
        if (tickers.length === 0) return;
        setLoading(true);
        setError("");
        try {
            const results = await Promise.all(tickers.map((tk) => fetchTickerData(tk, startDate, endDate, interval)));
            setRawData(results.flat());
            setPage(1);
        } catch (e) {
            setError(e.message);
        } finally {
            setLoading(false);
        }
    }, [tickers, startDate, endDate, interval]);

    // Pivot: one row per date, each ticker becomes a column
    const pivoted = useMemo(() => {
        const byDate = {};
        for (const row of data) {
            if (!byDate[row.date]) byDate[row.date] = { date: row.date };
            byDate[row.date][row.ticker] = row.adjClose;
        }
        return Object.values(byDate);
    }, [data]);

    const sorted = useMemo(() => {
        const copy = [...pivoted];
        copy.sort((a, b) => {
            let cmp = 0;
            if (sortCol === "date") cmp = a.date.localeCompare(b.date);
            else cmp = (a[sortCol] || 0) - (b[sortCol] || 0);
            return sortDir === "asc" ? cmp : -cmp;
        });
        return copy;
    }, [pivoted, sortCol, sortDir]);

    // Calculate annualized log returns per ticker
    const annualizedReturns = useMemo(() => {
        const factor = interval === "1mo" ? 12 : 252;
        const results = {};
        for (const tk of tickers) {
            const prices = data
                .filter((r) => r.ticker === tk)
                .sort((a, b) => a.date.localeCompare(b.date))
                .map((r) => r.adjClose);
            if (prices.length < 2) {
                results[tk] = { avgLogReturn: 0, annualized: 0, periods: 0 };
                continue;
            }
            let sum = 0;
            const n = prices.length - 1;
            for (let i = 1; i <= n; i++) {
                sum += Math.log(prices[i] / prices[i - 1]);
            }
            const avg = sum / n;
            results[tk] = { avgLogReturn: avg, annualized: avg * factor, periods: n };
        }
        return results;
    }, [data, tickers, interval]);

    const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
    const currentPage = Math.min(page, totalPages);
    const paged = sorted.slice((currentPage - 1) * pageSize, currentPage * pageSize);

    function handleSort(col) {
        if (sortCol === col) {
            setSortDir((d) => (d === "asc" ? "desc" : "asc"));
        } else {
            setSortCol(col);
            setSortDir("desc");
        }
        setPage(1);
    }

    function handleKeyDown(e) {
        if (e.key === "Enter") addTicker();
    }

    const pageNumbers = getPageNumbers(currentPage, totalPages);

    return (
        <div className="app">
            <div className="header">
                <h1>Historical Stock Data</h1>
                <p>Add tickers to view historical adjusted close prices</p>
            </div>

            <div className="filters">
                <div className="filter-row">
                    <div className="filter-group">
                        <label>Start Date</label>
                        <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                    </div>
                    <div className="filter-group">
                        <label>End Date</label>
                        <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                    </div>
                    <div className="filter-group">
                        <label>Interval</label>
                        <select value={interval} onChange={(e) => setInterval(e.target.value)}>
                            <option value="1d">Daily</option>
                            <option value="1mo">Monthly</option>
                        </select>
                    </div>
                    {tickers.length > 0 && (
                        <button className="refetch-btn" onClick={refetchAll} disabled={loading}>
                            {loading ? "Fetching..." : "Apply Filters"}
                        </button>
                    )}
                </div>
            </div>

            <div className="search-bar">
                <input
                    type="text"
                    placeholder="Enter ticker symbol (e.g. AAPL)"
                    value={input}
                    onChange={(e) => setInput(e.target.value.toUpperCase())}
                    onKeyDown={handleKeyDown}
                    disabled={loading}
                />
                <button onClick={addTicker} disabled={loading || !input.trim()}>
                    {loading ? "Loading..." : "Add Ticker"}
                </button>
            </div>

            {error && <div className="error-msg">{error}</div>}

            {clampInfo && (
                <div className="clamp-msg">
                    Clamped to {clampInfo.clampDate} (earliest date for {clampInfo.clampTicker}) — {clampInfo.removedCount} rows excluded
                </div>
            )}

            {tickers.length > 0 && (
                <div className="ticker-chips">
                    {tickers.map((t) => (
                        <span key={t} className="chip">
                            {t}
                            <button onClick={() => removeTicker(t)} title={`Remove ${t}`}>
                                &times;
                            </button>
                        </span>
                    ))}
                </div>
            )}

            <div className="main-content">
                <div className="table-container">
                    {data.length === 0 && !loading ? (
                        <div className="empty-state">
                            <div className="icon">&#x1F4C8;</div>
                            <h3>No data yet</h3>
                            <p>Add a ticker symbol above to get started</p>
                        </div>
                    ) : loading && data.length === 0 ? (
                        <div className="loading">
                            <div className="spinner" />
                            <p>Fetching data...</p>
                        </div>
                    ) : (
                        <>
                            <div className="table-scroll">
                                <table>
                                    <thead>
                                        {tickers.length > 1 && (
                                            <tr>
                                                <th rowSpan="1" />
                                                <th colSpan={tickers.length} className="group-header">
                                                    Close Adjusted
                                                </th>
                                            </tr>
                                        )}
                                        <tr>
                                            <th onClick={() => handleSort("date")} className={sortCol === "date" ? "sorted" : ""}>
                                                Date
                                                {sortCol === "date" && <span className="sort-arrow">{sortDir === "asc" ? "▲" : "▼"}</span>}
                                            </th>
                                            {tickers.map((tk) => (
                                                <th key={tk} onClick={() => handleSort(tk)} className={sortCol === tk ? "sorted" : ""}>
                                                    {tk}
                                                    {sortCol === tk && <span className="sort-arrow">{sortDir === "asc" ? "▲" : "▼"}</span>}
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {paged.map((row) => (
                                            <tr key={row.date}>
                                                <td>{row.date}</td>
                                                {tickers.map((tk) => (
                                                    <td key={tk} className="price">
                                                        {row[tk] != null ? `$${row[tk].toFixed(2)}` : "—"}
                                                    </td>
                                                ))}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            <div className="pagination">
                                <div className="page-size">
                                    <label>Rows:</label>
                                    <select
                                        value={pageSize}
                                        onChange={(e) => {
                                            setPageSize(Number(e.target.value));
                                            setPage(1);
                                        }}
                                    >
                                        {ROWS_OPTIONS.map((n) => (
                                            <option key={n} value={n}>
                                                {n}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div className="info">
                                    {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, sorted.length)} of {sorted.length} rows
                                </div>

                                <div className="controls">
                                    <button onClick={() => setPage(1)} disabled={currentPage <= 1} title="First">
                                        «
                                    </button>
                                    <button onClick={() => setPage((p) => p - 1)} disabled={currentPage <= 1} title="Previous">
                                        ‹
                                    </button>
                                    {pageNumbers.map((n, i) =>
                                        n === "..." ? (
                                            <span key={`dots-${i}`} style={{ color: "var(--text-muted)", padding: "0 4px" }}>
                                                …
                                            </span>
                                        ) : (
                                            <button key={n} className={n === currentPage ? "active" : ""} onClick={() => setPage(n)}>
                                                {n}
                                            </button>
                                        ),
                                    )}
                                    <button onClick={() => setPage((p) => p + 1)} disabled={currentPage >= totalPages} title="Next">
                                        ›
                                    </button>
                                    <button onClick={() => setPage(totalPages)} disabled={currentPage >= totalPages} title="Last">
                                        »
                                    </button>
                                </div>
                            </div>
                        </>
                    )}
                </div>

                {tickers.length > 0 && Object.keys(annualizedReturns).length > 0 && (
                    <div className="results-panel">
                        <h3>Annualized Log Returns</h3>
                        <p className="results-subtitle">
                            ln(t₁/t₀) averaged, × {interval === "1mo" ? "12" : "252"}
                        </p>
                        <div className="results-list">
                            {tickers.map((tk) => {
                                const r = annualizedReturns[tk];
                                if (!r) return null;
                                return (
                                    <div key={tk} className="result-card">
                                        <div className="result-ticker">{tk}</div>
                                        <div className="result-rows">
                                            <div className="result-row">
                                                <span className="result-label">Avg Log Return</span>
                                                <span className={`result-value ${r.avgLogReturn >= 0 ? "positive" : "negative"}`}>
                                                    {(Math.exp(r.avgLogReturn) - 1) * 100 >= 0 ? "+" : ""}
                                                    {((Math.exp(r.avgLogReturn) - 1) * 100).toFixed(4)}%
                                                </span>
                                            </div>
                                            <div className="result-row">
                                                <span className="result-label">Annualized</span>
                                                <span className={`result-value result-annualized ${r.annualized >= 0 ? "positive" : "negative"}`}>
                                                    {(Math.exp(r.annualized) - 1) * 100 >= 0 ? "+" : ""}
                                                    {((Math.exp(r.annualized) - 1) * 100).toFixed(2)}%
                                                </span>
                                            </div>
                                            <div className="result-row">
                                                <span className="result-label">Periods</span>
                                                <span className="result-value">{r.periods}</span>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

function getPageNumbers(current, total) {
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    const pages = [];
    pages.push(1);
    if (current > 3) pages.push("...");
    for (let i = Math.max(2, current - 1); i <= Math.min(total - 1, current + 1); i++) {
        pages.push(i);
    }
    if (current < total - 2) pages.push("...");
    pages.push(total);
    return pages;
}

export default App;
