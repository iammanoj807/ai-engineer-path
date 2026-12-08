import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Box, Button, CircularProgress, Fab, IconButton, Paper, Stack, TextField, Typography } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import TableChartRoundedIcon from '@mui/icons-material/TableChartRounded';
import TerminalRoundedIcon from '@mui/icons-material/TerminalRounded';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import RestartAltRoundedIcon from '@mui/icons-material/RestartAltRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import { format } from 'date-fns';
import { CONFIDENT, TAP, px, useTextSize } from '../learning/learning';
import { CodeBlock } from '../learning/LearningParts';
import { ProseText } from '../learning/GlossaryText';
import type { Prose } from '../learning/glossaryContext';
import { MermaidDiagram } from '../learning/MermaidDiagram';
import { practiceDbDiagram, practiceTables, type SqlCell } from '../../data/sqlPracticeDb';
import type { SqlExample, SqlResultTable } from '../../data/sql';
import { loadSqlEngine } from '../../utils/sqlEngine';
import { runOnPracticeDb, type QueryResult } from '../../utils/sqlRunner';
import {
    DATABASE_BOX,
    MAX_SAVED_QUERIES,
    groupByTopic,
    outcomeOf,
    readSqlDraft,
    savedNewestFirst,
    sqlToRun,
    writeSqlDraft,
    type SavedSqlQueryEntry,
} from '../../utils/sqlQueries';
import { useSqlQueriesStore, useSqlTopic } from './sqlContext';
import { QUICK_BOX_EDGE, QUICK_BOX_WIDTH } from './quickBoxLayout';

// The SQL page's own pieces: result tables, the box that runs a query on the
// practice database, worked examples, and the practice database itself.

export const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const NULL_COLOUR = '#90a4ae';
const ERROR = '#ef9a9a';

const cellText = (cell: SqlCell) => (cell === null ? 'NULL' : String(cell));

/** A query's result as a small table. NULL is shown as a grey NULL, never as an empty cell. */
export const ResultTable = ({
    result,
    keys,
    showCount = true,
}: {
    result: SqlResultTable;
    /** Marks key columns in the header (the practice database view). */
    keys?: Record<string, 'PK' | 'FK' | undefined>;
    showCount?: boolean;
}) => {
    const t = useTextSize();
    const count = result.rows.length;
    return (
        <Box>
            {/* As wide as its columns need (a narrow result stays narrow), scrolling sideways past the page width. */}
            <Box sx={{ display: 'inline-block', maxWidth: '100%', verticalAlign: 'top', overflowX: 'auto', borderRadius: 2, border: '1px solid rgba(255,255,255,0.1)', bgcolor: 'rgba(0,0,0,0.25)' }}>
                <Box
                    component="table"
                    sx={{ borderCollapse: 'collapse', fontFamily: MONO, fontSize: px(t.code), lineHeight: 1.5 }}
                >
                    <thead>
                        <tr>
                            {result.columns.map(column => (
                                <Box
                                    component="th"
                                    key={column}
                                    scope="col"
                                    sx={{ textAlign: 'left', px: 1.5, py: 0.75, whiteSpace: 'nowrap', fontWeight: 700, color: 'text.primary', bgcolor: 'rgba(255,255,255,0.06)' }}
                                >
                                    {column}
                                    {keys?.[column] && (
                                        <Box component="span" sx={{ ml: 0.75, fontSize: '0.75em', fontWeight: 800, color: keys[column] === 'PK' ? '#ffca28' : '#4dd0e1' }}>
                                            {keys[column]}
                                        </Box>
                                    )}
                                </Box>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {result.rows.map((row, rowIndex) => (
                            <tr key={rowIndex}>
                                {row.map((cell, cellIndex) => (
                                    <Box
                                        component="td"
                                        key={cellIndex}
                                        sx={{
                                            px: 1.5,
                                            py: 0.5,
                                            whiteSpace: 'nowrap',
                                            textAlign: typeof cell === 'number' ? 'right' : 'left',
                                            fontVariantNumeric: 'tabular-nums',
                                            color: cell === null ? NULL_COLOUR : 'text.primary',
                                            fontStyle: cell === null ? 'italic' : 'normal',
                                            borderTop: '1px solid rgba(255,255,255,0.06)',
                                        }}
                                    >
                                        {cellText(cell)}
                                    </Box>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </Box>
            </Box>
            {showCount && (
                <Typography color="text.secondary" sx={{ display: 'block', mt: 0.5, fontSize: px(t.small) }}>
                    {count === 0 ? 'No rows.' : count === 1 ? '1 row' : `${count} rows`}
                </Typography>
            )}
        </Box>
    );
};

type RunState =
    | { status: 'idle' }
    | { status: 'running' }
    | { status: 'done'; result: QueryResult; partial: boolean }
    | { status: 'failed'; message: string; partial: boolean };

/** A plain-English hint for the database errors beginners meet most. */
const errorHint = (message: string) => {
    if (/no such column/i.test(message)) return 'Check the spelling, and that the column is in a table you named in FROM or JOIN. Open "The practice database" to see every column.';
    if (/no such table/i.test(message)) return 'The six tables are departments, employees, customers, orders, products and order_items.';
    if (/ambiguous column/i.test(message)) return 'Two joined tables have a column with this name. Put the table (or its alias) in front: e.dept_id.';
    if (/syntax error/i.test(message)) return 'Look just before the word shown: often a missing comma, a missing quote, or a clause in the wrong order.';
    if (/misuse of aggregate/i.test(message)) return 'An aggregate like SUM or COUNT can\'t go in WHERE. Filter groups with HAVING instead.';
    if (/GROUP BY/i.test(message)) return 'Every column in SELECT must be in GROUP BY or inside an aggregate.';
    return null;
};

/** Where a run box saves the queries you run in it. */
export interface SqlRunBoxSave {
    /** Unique within the topic: "practice", "your-turn", "example-2", "answer-write". */
    key: string;
    /** Shown next to each saved query, in words: "Step 3 · Practice box". */
    place: string;
    /** Start with the last query you ran here, instead of the starter query. */
    restore?: boolean;
}

/**
 * Edit a query and run it on a fresh copy of the practice database. The SQLite
 * engine loads the first time Run is pressed; every run starts from clean tables.
 * With something selected, only the selection runs. With `saveAs`, every query
 * you wrote or changed is saved when it runs, with the topic and place.
 */
export const SqlRunBox = ({
    initialSql,
    accent,
    label = 'Try it: edit the query, then run it',
    saveAs,
    bare = false,
}: {
    initialSql: string;
    accent: string;
    label?: string;
    saveAs?: SqlRunBoxSave;
    /** Without its frame and label, for a box that sits in a panel of its own. */
    bare?: boolean;
}) => {
    const t = useTextSize();
    const store = useSqlQueriesStore();
    const topic = useSqlTopic();
    const box = saveAs ? `${topic?.topicId ?? DATABASE_BOX}/${saveAs.key}` : null;
    const history = useMemo(() => (store && box ? savedNewestFirst(store.queries, box) : []), [store, box]);
    // A box that restores shows what you last typed in it on this device, else the last query you ran
    // there (once the list has loaded, so on any device), else the starter query.
    const draftBox = saveAs?.restore ? box : null;
    const [draft, setDraft] = useState<string | null>(() => (draftBox ? readSqlDraft(draftBox) : null));
    const query = draft ?? (saveAs?.restore ? history[0]?.sql : undefined) ?? initialSql;
    const [state, setState] = useState<RunState>({ status: 'idle' });
    const [hasSelection, setHasSelection] = useState(false);
    const [saved, setSaved] = useState(false);
    const [showHistory, setShowHistory] = useState(false);
    const inputRef = useRef<HTMLTextAreaElement>(null);

    const checkSelection = useCallback(() => {
        const el = inputRef.current;
        setHasSelection(el !== null && sqlToRun(el.value, el.selectionStart, el.selectionEnd).partial);
    }, []);

    // Selections made by touch (dragging the handles on a phone) only show up as selectionchange.
    useEffect(() => {
        const onSelectionChange = () => {
            if (document.activeElement === inputRef.current) checkSelection();
        };
        document.addEventListener('selectionchange', onSelectionChange);
        return () => document.removeEventListener('selectionchange', onSelectionChange);
    }, [checkSelection]);

    const changeText = (sql: string) => {
        setDraft(sql);
        if (draftBox) writeSqlDraft(draftBox, sql);
    };

    const replaceText = (sql: string) => {
        changeText(sql);
        setState({ status: 'idle' });
        setHasSelection(false);
        setSaved(false);
    };

    // Deleting a saved query leaves the box as it is, even when the box was showing that query.
    const removeSaved = (id: string) => {
        if (draft === null) changeText(query);
        store?.remove(id);
    };

    const run = async () => {
        const el = inputRef.current;
        const { sql, partial } = sqlToRun(query, el?.selectionStart ?? 0, el?.selectionEnd ?? 0);
        setState({ status: 'running' });
        setSaved(false);
        let outcome: string;
        let ok: boolean;
        try {
            const engine = await loadSqlEngine();
            const result = runOnPracticeDb(engine, sql);
            setState({ status: 'done', result, partial });
            outcome = outcomeOf(result);
            ok = true;
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            setState({ status: 'failed', message, partial });
            outcome = message;
            ok = false;
        }
        // Only what you wrote or changed is saved: an untouched example isn't yours.
        if (store && box && saveAs && query.trim() !== initialSql.trim()) {
            store.save({ sql, box, place: saveAs.place, topicId: topic?.topicId, topicName: topic?.topicName, ranAt: Date.now(), outcome, ok });
            setSaved(true);
        }
    };

    const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void run();
        }
    };

    const ran = state.status === 'done' || state.status === 'failed';

    return (
        <Box sx={bare ? undefined : { p: { xs: 1.5, sm: 2 }, borderRadius: 2, border: '1px dashed', borderColor: `${accent}66`, bgcolor: 'rgba(255,255,255,0.02)' }}>
            {!bare && (
                <Typography variant="caption" sx={{ display: 'block', color: accent, fontWeight: 800, letterSpacing: 0.8, mb: 1 }}>
                    {label.toUpperCase()}
                </Typography>
            )}
            <TextField
                multiline
                fullWidth
                minRows={3}
                value={query}
                inputRef={inputRef}
                onChange={event => {
                    changeText(event.target.value);
                    checkSelection();
                }}
                onKeyDown={onKeyDown}
                slotProps={{
                    htmlInput: {
                        spellCheck: false,
                        autoCapitalize: 'off',
                        autoCorrect: 'off',
                        'aria-label': 'SQL query',
                        onSelect: checkSelection,
                        onKeyUp: checkSelection,
                        onMouseUp: checkSelection,
                        onTouchEnd: checkSelection,
                        style: { fontFamily: MONO, fontSize: px(t.code), lineHeight: 1.55 },
                    },
                }}
                sx={{ '& .MuiInputBase-root': { bgcolor: '#0f1523' } }}
            />
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                <Button
                    variant="contained"
                    onClick={() => void run()}
                    // Keep the focus, and so the highlighted selection, in the box.
                    onMouseDown={event => event.preventDefault()}
                    disabled={state.status === 'running'}
                    startIcon={state.status === 'running' ? <CircularProgress size={16} color="inherit" /> : <PlayArrowRoundedIcon />}
                    sx={{ minHeight: TAP, px: 2, textTransform: 'none', fontWeight: 700 }}
                >
                    {hasSelection ? 'Run selection' : 'Run'}
                </Button>
                <Button
                    onClick={() => replaceText(initialSql)}
                    startIcon={<RestartAltRoundedIcon />}
                    sx={{ minHeight: TAP, px: 1.5, textTransform: 'none', fontWeight: 700, color: 'text.secondary' }}
                >
                    Reset
                </Button>
                <Typography color="text.secondary" sx={{ fontSize: px(t.small) }}>
                    Select part of it to run only that part.
                    <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}> Ctrl or ⌘ + Enter runs it.</Box>
                </Typography>
            </Stack>
            <Box aria-live="polite" sx={{ mt: state.status === 'idle' ? 0 : 1.5 }}>
                {ran && state.partial && (
                    <Typography color="text.secondary" sx={{ fontSize: px(t.small), mb: 1 }}>
                        Ran only the part you selected, on a fresh copy of the database: anything you didn't select (a CREATE, an INSERT) didn't run.
                    </Typography>
                )}
                {state.status === 'running' && (
                    <Typography color="text.secondary" sx={{ fontSize: px(t.small) }}>Running…</Typography>
                )}
                {state.status === 'done' && (
                    state.result.columns.length > 0 ? (
                        <ResultTable result={state.result} />
                    ) : (
                        <Typography color="text.secondary" sx={{ fontSize: px(t.small) }}>
                            Done. {state.result.changed} {state.result.changed === 1 ? 'row' : 'rows'} changed. Add a SELECT after it to see the table. (Every run starts again from the original data.)
                        </Typography>
                    )
                )}
                {state.status === 'failed' && <ErrorBox message={state.message} hint={errorHint(state.message)} />}
                {ran && saved && (
                    <Typography color="text.secondary" sx={{ fontSize: px(t.small), mt: 1 }}>
                        Saved, with where you ran it. Find it below, or in "My saved queries" at the top of the page.
                    </Typography>
                )}
            </Box>
            {history.length > 0 && (
                <Box sx={{ mt: 1 }}>
                    <Button
                        size="small"
                        onClick={() => setShowHistory(open => !open)}
                        aria-expanded={showHistory}
                        startIcon={<HistoryRoundedIcon />}
                        sx={{ minHeight: TAP, px: 1, ml: -1, textTransform: 'none', fontWeight: 700, color: 'text.secondary', fontSize: px(t.small) }}
                    >
                        {showHistory ? 'Hide' : 'Show'} your queries here ({history.length})
                    </Button>
                    {showHistory && (
                        <Stack spacing={1} sx={{ mt: 0.5 }}>
                            {history.map(entry => (
                                <SavedQueryCard key={entry.id} entry={entry} onDelete={() => removeSaved(entry.id)}>
                                    <Button
                                        size="small"
                                        onClick={() => {
                                            replaceText(entry.sql);
                                            inputRef.current?.focus();
                                        }}
                                        sx={{ minHeight: TAP, px: 1, ml: -1, textTransform: 'none', fontWeight: 700, color: accent, fontSize: px(t.small) }}
                                    >
                                        Put it back in the box
                                    </Button>
                                </SavedQueryCard>
                            ))}
                        </Stack>
                    )}
                </Box>
            )}
        </Box>
    );
};

/** Every saved query, grouped by topic, newest first, with a way back to where it was run. */
export const SavedQueriesPanel = ({ accent, openTopic }: { accent: string; openTopic: (topicId: string) => void }) => {
    const t = useTextSize();
    const store = useSqlQueriesStore();
    const [search, setSearch] = useState('');
    const all = useMemo(() => store?.queries ?? {}, [store]);
    const groups = useMemo(() => {
        const q = search.trim().toLowerCase();
        const matching = Object.fromEntries(
            Object.entries(all).filter(([, saved]) =>
                !q || [saved.sql, saved.place, saved.topicName ?? 'the practice database'].some(text => text.toLowerCase().includes(q))
            )
        );
        return groupByTopic(matching);
    }, [all, search]);

    if (Object.keys(all).length === 0) {
        return (
            <Typography variant="body2" sx={{ color: 'text.primary' }}>
                Nothing saved yet. Every query you write (or change) and run, in a lesson's boxes or the practice database box,
                is saved here automatically, with the lesson and the step you ran it in.
            </Typography>
        );
    }

    return (
        <Stack spacing={2.5}>
            <Typography variant="body2" sx={{ color: 'text.primary' }}>
                Every query you wrote (or changed) and ran is saved here automatically, newest first, with the lesson and the step
                you ran it in. Running the same query again in the same place moves it to the top instead of saving a copy.
                The newest {MAX_SAVED_QUERIES} are kept, in your account rather than this browser, so clearing cookies or
                browser data doesn't lose them. Tap × on one to delete it.
            </Typography>
            <TextField
                size="small"
                placeholder="Search your queries"
                value={search}
                onChange={event => setSearch(event.target.value)}
                slotProps={{ htmlInput: { 'aria-label': 'Search your saved queries' } }}
                sx={{ maxWidth: 420 }}
            />
            {groups.length === 0 && (
                <Typography variant="body2" color="text.secondary">No saved queries match.</Typography>
            )}
            {groups.map(group => (
                <Box key={group.topicId ?? DATABASE_BOX}>
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
                        <Typography fontWeight={800} color="text.primary" sx={{ flex: 1, minWidth: 160, overflowWrap: 'anywhere' }}>
                            {group.title}
                        </Typography>
                        {group.topicId && (
                            <Button
                                size="small"
                                onClick={() => openTopic(group.topicId!)}
                                sx={{ minHeight: TAP, px: 1, textTransform: 'none', fontWeight: 700, color: accent, fontSize: px(t.small) }}
                            >
                                Open topic
                            </Button>
                        )}
                    </Stack>
                    <Stack spacing={1}>
                        {group.entries.map(entry => (
                            <SavedQueryCard key={entry.id} entry={entry} showPlace onDelete={() => store?.remove(entry.id)}>
                                <TrySavedQuery sql={entry.sql} accent={accent} />
                            </SavedQueryCard>
                        ))}
                    </Stack>
                </Box>
            ))}
        </Stack>
    );
};

/** Run a saved query again, without saving it a second time. */
const TrySavedQuery = ({ sql, accent }: { sql: string; accent: string }) => {
    const t = useTextSize();
    const [trying, setTrying] = useState(false);
    return trying ? (
        <Box sx={{ mt: 1 }}>
            <SqlRunBox initialSql={sql} accent={accent} />
        </Box>
    ) : (
        <Button
            size="small"
            onClick={() => setTrying(true)}
            startIcon={<PlayArrowRoundedIcon />}
            sx={{ minHeight: TAP, px: 1, ml: -1, textTransform: 'none', fontWeight: 700, fontSize: px(t.small), color: accent }}
        >
            Try it yourself
        </Button>
    );
};

/** One saved query: when and where it ran, what it gave, and the SQL, with a × to delete it. Actions go underneath. */
const SavedQueryCard = ({ entry, showPlace = false, onDelete, children }: { entry: SavedSqlQueryEntry; showPlace?: boolean; onDelete: () => void; children?: ReactNode }) => {
    const t = useTextSize();
    return (
        <Box sx={{ p: 1.25, borderRadius: 2, bgcolor: 'rgba(0,0,0,0.25)', border: '1px solid rgba(255,255,255,0.08)', minWidth: 0 }}>
            <Stack direction="row" spacing={1} useFlexGap alignItems="flex-start">
                <Typography color="text.secondary" sx={{ flex: 1, minWidth: 0, fontSize: px(t.small) }}>
                    {showPlace && <Box component="span" sx={{ color: 'text.primary', fontWeight: 700 }}>{entry.place} · </Box>}
                    {format(entry.ranAt, 'd MMM yyyy, HH:mm')} ·{' '}
                    <Box component="span" sx={{ color: entry.ok ? CONFIDENT : ERROR }}>{entry.outcome}</Box>
                </Typography>
                {/* Pulled into the card's padding, so the tap target stays full size without making the row taller. */}
                <IconButton
                    aria-label="Delete this saved query"
                    title="Delete"
                    onClick={onDelete}
                    sx={{ width: TAP, height: TAP, my: -1.25, mr: -1, color: 'text.secondary', '&:hover': { color: ERROR } }}
                >
                    <CloseRoundedIcon fontSize="small" />
                </IconButton>
            </Stack>
            <Box
                component="pre"
                sx={{ m: 0, mt: 0.75, fontFamily: MONO, fontSize: px(t.code), lineHeight: 1.5, color: 'text.primary', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '12em', overflowY: 'auto' }}
            >
                {entry.sql}
            </Box>
            {children}
        </Box>
    );
};

/** The error box for a query the database refuses. */
const ErrorBox = ({ message, hint }: { message: string; hint?: string | null }) => {
    const t = useTextSize();
    return (
        <Box sx={{ p: 1.5, borderRadius: 2, bgcolor: 'rgba(239,154,154,0.08)', border: '1px solid rgba(239,154,154,0.3)' }}>
            <Typography sx={{ color: ERROR, fontFamily: MONO, fontSize: px(t.code), overflowWrap: 'anywhere' }}>
                {message}
            </Typography>
            {hint && (
                <Typography color="text.secondary" sx={{ mt: 0.5, fontSize: px(t.small) }}>
                    {hint}
                </Typography>
            )}
        </Box>
    );
};

/** The database's error for a query, with a plain-English hint for the common ones. */
export const QueryError = ({ message }: { message: string }) => <ErrorBox message={message} hint={errorHint(message)} />;

/** What an example gives back: its rows, or — for one that is meant to fail — the database's error. */
export const ExampleOutcome = ({ example }: { example: Pick<SqlExample, 'result' | 'error'> }) => (
    <>
        <Typography variant="caption" sx={{ display: 'block', color: example.error ? ERROR : 'text.secondary', fontWeight: 800, letterSpacing: 0.8, mt: 1.5, mb: 0.75 }}>
            {example.error ? 'RESULT: THE DATABASE REFUSES IT' : 'RESULT'}
        </Typography>
        {example.error ? <ErrorBox message={example.error} /> : example.result && <ResultTable result={example.result} />}
    </>
);

/** A worked example: the query, the rows it returns, what to notice, and a box to try it yourself. */
export const ExampleBlock = ({
    example,
    number,
    accent,
    note,
    saveAs,
}: {
    example: SqlExample;
    number?: number;
    accent: string;
    /** The note, with its glossary words marked. */
    note?: Prose;
    /** Where queries changed in "Try it yourself" are saved. */
    saveAs?: SqlRunBoxSave;
}) => (
    <Box>
        <Typography variant="body1" sx={{ fontWeight: 700, color: 'text.primary', mb: 1 }}>
            {number !== undefined && (
                <Box component="span" sx={{ color: accent, mr: 1 }}>Example {number}.</Box>
            )}
            {example.title}
        </Typography>
        <CodeBlock code={example.sql} language="sql" />
        <ExampleOutcome example={example} />
        {example.note && (
            <Typography variant="body2" sx={{ mt: 1, color: 'text.primary' }}>
                <ProseText value={note ?? example.note} />
            </Typography>
        )}
        <TryIt sql={example.sql} accent={accent} saveAs={saveAs} />
    </Box>
);

/** A button that opens the query in a run box, to change it and run it. */
const TryIt = ({ sql, accent, saveAs }: { sql: string; accent: string; saveAs?: SqlRunBoxSave }) => {
    const t = useTextSize();
    const [trying, setTrying] = useState(false);
    return trying ? (
        <Box sx={{ mt: 1.5 }}>
            <SqlRunBox initialSql={sql} accent={accent} saveAs={saveAs} />
        </Box>
    ) : (
        <Button
            size="small"
            onClick={() => setTrying(true)}
            startIcon={<PlayArrowRoundedIcon />}
            sx={{ minHeight: TAP, mt: 0.5, px: 1, ml: -1, textTransform: 'none', fontWeight: 700, color: accent, fontSize: px(t.small) }}
        >
            Try it yourself
        </Button>
    );
};

/** A practice answer's query: the SQL, the rows it returns, and a box to try it. */
export const AnswerQuery = ({
    query,
    accent,
    saveAs,
}: {
    query: Pick<SqlExample, 'sql' | 'result' | 'error'>;
    accent: string;
    saveAs?: SqlRunBoxSave;
}) => (
    <Box>
        <CodeBlock code={query.sql} language="sql" />
        <ExampleOutcome example={query} />
        <TryIt sql={query.sql} accent={accent} saveAs={saveAs} />
    </Box>
);

/** The six practice tables: how they connect, every row, and a box to run any query. */
export const PracticeDatabase = ({ accent }: { accent: string }) => {
    const t = useTextSize();
    return (
        <Stack spacing={3}>
            <Typography variant="body2" sx={{ color: 'text.primary' }}>
                Every example in this course runs on these six tables. They are small on purpose: get to know the rows,
                and you can check any answer by eye. Grey <Box component="span" sx={{ color: NULL_COLOUR, fontStyle: 'italic', fontFamily: MONO }}>NULL</Box> means
                no value. <Box component="span" sx={{ color: '#ffca28', fontWeight: 800 }}>PK</Box> marks a primary key
                and <Box component="span" sx={{ color: '#4dd0e1', fontWeight: 800 }}>FK</Box> a foreign key.
            </Typography>
            <MermaidDiagram code={practiceDbDiagram.code} caption={practiceDbDiagram.caption} title="The practice database" />
            {practiceTables.map(table => (
                <Box key={table.name}>
                    <Typography sx={{ fontFamily: MONO, fontWeight: 800, color: accent, fontSize: px(t.body1) }}>
                        {table.name}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                        {table.about}
                    </Typography>
                    <ResultTable
                        result={{ columns: table.columns.map(column => column.name), rows: table.rows }}
                        keys={Object.fromEntries(table.columns.map(column => [column.name, column.key]))}
                    />
                </Box>
            ))}
            <SqlRunBox
                initialSql={'SELECT *\nFROM employees\nORDER BY emp_id;'}
                accent={accent}
                label="Run any query on the practice database"
                saveAs={{ key: 'database', place: 'The practice database', restore: true }}
            />
        </Stack>
    );
};

const KEY_COLOURS = { PK: '#ffca28', FK: '#4dd0e1' };

/** Every practice table and its columns, one line each, to glance at while writing a query. */
export const TableColumns = () => {
    const t = useTextSize();
    return (
        <Box sx={{ mb: 1.5, p: 1.25, borderRadius: 2, bgcolor: 'rgba(0,0,0,0.25)', border: '1px solid rgba(255,255,255,0.08)' }}>
            {practiceTables.map(table => (
                <Typography key={table.name} sx={{ fontFamily: MONO, fontSize: px(t.code), lineHeight: 1.6, overflowWrap: 'anywhere' }}>
                    <Box component="span" sx={{ color: 'text.primary', fontWeight: 800 }}>{table.name}</Box>
                    <Box component="span" sx={{ color: 'text.secondary' }}>(</Box>
                    {table.columns.map((column, index) => (
                        <Box component="span" key={column.name}>
                            {index > 0 && <Box component="span" sx={{ color: 'text.secondary' }}>, </Box>}
                            <Box component="span" sx={{ color: column.key ? KEY_COLOURS[column.key] : 'text.secondary' }}>{column.name}</Box>
                        </Box>
                    ))}
                    <Box component="span" sx={{ color: 'text.secondary' }}>)</Box>
                </Typography>
            ))}
            <Typography color="text.secondary" sx={{ mt: 0.75, fontSize: px(t.small) }}>
                <Box component="span" sx={{ color: KEY_COLOURS.PK, fontWeight: 700 }}>Yellow</Box> is a primary key,{' '}
                <Box component="span" sx={{ color: KEY_COLOURS.FK, fontWeight: 700 }}>blue</Box> a foreign key.
            </Typography>
        </Box>
    );
};

/**
 * A run box always one tap away, so a question can be read and answered
 * without scrolling down to a box. A button in the corner opens it. On a wide
 * screen it takes a column on the right and the page narrows beside it (give
 * the page column roomForQuickBox while it is open), so nothing being read is
 * under it; on a narrower one it is a sheet along the bottom. It doesn't block
 * the page: you can keep scrolling and reading while it is open. Hiding it
 * keeps the query and its result for when it opens again.
 */
export const FloatingSqlBox = ({
    accent,
    open,
    onOpenChange,
}: {
    accent: string;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}) => {
    const t = useTextSize();
    // Built on first open, then only hidden, so the query and its result stay.
    const [opened, setOpened] = useState(false);
    const [showTables, setShowTables] = useState(false);
    const panelRef = useRef<HTMLDivElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);
    // On a phone, focusing the box would raise the keyboard over the question.
    const [canHover] = useState(() => window.matchMedia?.('(hover: hover)').matches ?? true);

    useEffect(() => {
        if (open && canHover) panelRef.current?.querySelector<HTMLTextAreaElement>('textarea[aria-label="SQL query"]')?.focus();
    }, [open, canHover]);

    const hide = () => {
        onOpenChange(false);
        window.requestAnimationFrame(() => buttonRef.current?.focus());
    };

    return (
        <>
            <Fab
                ref={buttonRef}
                variant="extended"
                onClick={() => {
                    onOpenChange(true);
                    setOpened(true);
                }}
                aria-expanded={open}
                sx={{
                    display: open ? 'none' : 'inline-flex',
                    position: 'fixed',
                    right: { xs: 16, sm: 24 },
                    bottom: { xs: 'calc(16px + env(safe-area-inset-bottom))', sm: 24 },
                    zIndex: 1250,
                    textTransform: 'none',
                    fontWeight: 800,
                    color: '#0b0f14',
                    bgcolor: accent,
                    '&:hover': { bgcolor: accent, filter: 'brightness(1.1)' },
                }}
            >
                <TerminalRoundedIcon sx={{ mr: 1 }} />
                Run SQL
            </Fab>
            <Paper
                ref={panelRef}
                role="region"
                aria-label="Quick query box"
                elevation={12}
                onKeyDown={event => {
                    if (event.key === 'Escape') hide();
                }}
                sx={{
                    display: open ? 'flex' : 'none',
                    flexDirection: 'column',
                    position: 'fixed',
                    zIndex: 1250,
                    left: { xs: 0, lg: 'auto' },
                    right: { xs: 0, lg: QUICK_BOX_EDGE },
                    bottom: { xs: 0, lg: QUICK_BOX_EDGE },
                    width: { lg: QUICK_BOX_WIDTH },
                    maxHeight: { xs: '55vh', lg: '75vh' },
                    pb: { xs: 'env(safe-area-inset-bottom)', lg: 0 },
                    bgcolor: '#1f283b',
                    backgroundImage: 'none',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: { xs: '16px 16px 0 0', lg: 3 },
                }}
            >
                <Stack direction="row" alignItems="center" spacing={0.5} sx={{ pl: 2, pr: 0.5, py: 0.5, borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
                    <Typography variant="caption" sx={{ flex: 1, color: accent, fontWeight: 800, letterSpacing: 0.8 }}>
                        QUICK QUERY BOX
                    </Typography>
                    <Button
                        size="small"
                        onClick={() => setShowTables(shown => !shown)}
                        aria-expanded={showTables}
                        startIcon={<TableChartRoundedIcon />}
                        sx={{ minHeight: TAP, px: 1, textTransform: 'none', fontWeight: 700, color: 'text.secondary', fontSize: px(t.small) }}
                    >
                        {showTables ? 'Hide tables' : 'Tables'}
                    </Button>
                    <IconButton onClick={hide} aria-label="Hide the query box" title="Hide (Esc)" sx={{ width: TAP, height: TAP, color: 'text.secondary' }}>
                        <CloseRoundedIcon />
                    </IconButton>
                </Stack>
                {opened && (
                    <Box sx={{ overflowY: 'auto', p: 1.5 }}>
                        {showTables && <TableColumns />}
                        <SqlRunBox
                            bare
                            initialSql={'-- Runs on the practice database. Tap Tables to see every column.\nSELECT *\nFROM departments;'}
                            accent={accent}
                            saveAs={{ key: 'quick', place: 'Quick query box', restore: true }}
                        />
                    </Box>
                )}
            </Paper>
            {/* Room at the end of the page, so the button, or the sheet below lg, never covers the last lines. */}
            <Box aria-hidden sx={{ height: open ? { xs: '55vh', lg: 96 } : 96 }} />
        </>
    );
};
