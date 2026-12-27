using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;

namespace Orsted
{
    public sealed class Item
    {
        public string id = "", name = "", category = "";
        public List<string> aliases, path;
        public string sub, blocked, media;
        public bool absent, animated, old;
        public int copy;
    }

    public sealed class Alias
    {
        public string alias = "", id = "", name = "";
        public bool missing;
    }

    public sealed class Usage
    {
        public List<string> recent = new List<string>(), favorites = new List<string>();
        public Dictionary<string, double> count = new Dictionary<string, double>();
    }

    public sealed class Row
    {
        public string Id, Name, Category, Detail = "";
        public bool Dim, Broken, Audio;
    }

    public sealed class Phrase
    {
        public readonly string Raw;
        public readonly byte[] Bytes, Initials;
        public readonly int[] From, To;

        public Phrase(string s)
        {
            Raw = s;
            Bytes = Encoding.UTF8.GetBytes(Fold(s));
            var a = new List<int>();
            var b = new List<int>();
            Split(Bytes, a, b);
            From = a.ToArray();
            To = b.ToArray();
            Initials = From.Select(i => Bytes[i]).ToArray();
        }

        public static void Split(byte[] t, List<int> from, List<int> to)
        {
            var at = 0;
            for (var i = 0; i <= t.Length; i++)
            {
                if (i < t.Length && t[i] != 32) continue;
                if (i > at) { from.Add(at); to.Add(i); }
                at = i + 1;
            }
        }

        public static string Fold(string s)
        {
            var o = new StringBuilder();
            var gap = false;
            var d = s.Normalize(NormalizationForm.FormD);
            for (var i = 0; i < d.Length; i++)
            {
                var c = CharUnicodeInfo.GetUnicodeCategory(d, i);
                var pair = char.IsHighSurrogate(d[i]) && i + 1 < d.Length;
                if (c == UnicodeCategory.NonSpacingMark) { if (pair) i++; continue; }
                var keep = c <= UnicodeCategory.OtherLetter || c == UnicodeCategory.SpacingCombiningMark || (c >= UnicodeCategory.DecimalDigitNumber && c <= UnicodeCategory.OtherNumber);
                if (!keep) { gap = true; if (pair) i++; continue; }
                if (gap && o.Length > 0) o.Append(' ');
                gap = false;
                if (pair) { o.Append(d.Substring(i, 2).ToLowerInvariant()); i++; continue; }
                var ch = d[i];
                if (ch >= '\uFF01' && ch <= '\uFF5E') ch = (char)(ch - 0xFEE0);
                if (ch == 'ß' || ch == 'ẞ') o.Append("ss"); else o.Append(char.ToLowerInvariant(ch));
            }
            return o.ToString().Normalize(NormalizationForm.FormC);
        }
    }

    public sealed class Index
    {
        sealed class Entry { public Item Item; public Phrase Name, Context; public Phrase[] Aliases; }
        struct Hit { public int Tier, At; public double Score; public string Via; }

        public static readonly Dictionary<char, string> Prefixes = new Dictionary<char, string> { { 'p', "preset" }, { 'v', "video" }, { 'a', "audio" }, { 't', "transition" }, { 'c', "command" } };
        public static readonly Dictionary<string, string> Kinds = new Dictionary<string, string> { { "video", "Video effect" }, { "audio", "Audio effect" }, { "preset", "Preset" }, { "transition", "Transition" }, { "command", "Command" } };
        static readonly Dictionary<string, double> Weights = new Dictionary<string, double> { { "video", 14 }, { "preset", 10 }, { "audio", 6 }, { "transition", 2 }, { "command", 0 } };

        List<Entry> entries = new List<Entry>();
        Dictionary<string, int> byId = new Dictionary<string, int>();
        List<Alias> aliases = new List<Alias>();
        List<KeyValuePair<byte[], Alias>> keys = new List<KeyValuePair<byte[], Alias>>();
        public Usage Usage = new Usage();
        public bool Adaptive = true;
        public Comparison<string> Natural = (a, b) => string.Compare(a, b, StringComparison.CurrentCultureIgnoreCase);

        public int Count { get { return entries.Count; } }

        public List<Alias> Aliases
        {
            get { return aliases; }
            set { aliases = value; keys = value.Select(a => new KeyValuePair<byte[], Alias>(Encoding.UTF8.GetBytes(Phrase.Fold(a.alias)), a)).ToList(); }
        }

        public void Load(IEnumerable<Item> items)
        {
            entries = items.Select(i => new Entry { Item = i, Name = new Phrase(i.name), Aliases = (i.aliases ?? new List<string>()).Select(a => new Phrase(a)).Where(p => p.Bytes.Length > 0).ToArray(), Context = new Phrase(string.Join(" ", new[] { i.sub ?? "" }.Concat(i.path ?? new List<string>()))) }).ToList();
            byId = new Dictionary<string, int>();
            for (var i = 0; i < entries.Count; i++) if (!byId.ContainsKey(entries[i].Item.id)) byId[entries[i].Item.id] = i;
        }

        public Item Find(string id) { int i; return byId.TryGetValue(id, out i) ? entries[i].Item : null; }

        public static string Split(string query, out string text)
        {
            var t = query.TrimStart(' ');
            string k;
            if (t.Length > 1 && t[1] == ':' && Prefixes.TryGetValue(char.ToLowerInvariant(t[0]), out k)) { text = t.Substring(2); return k; }
            text = query;
            return null;
        }

        static bool Starts(byte[] t, int at, byte[] q, int a, int b)
        {
            if (at + b - a > t.Length) return false;
            for (var i = a; i < b; i++) if (t[at + i - a] != q[i]) return false;
            return true;
        }

        static bool Contains(byte[] t, int from, int to, byte[] q, int a, int b)
        {
            if (a == b) return false;
            for (var i = from; i <= to - (b - a); i++) if (t[i] == q[a] && Starts(t, i, q, a, b)) return true;
            return false;
        }

        static bool Near(byte[] a, int i, int ie, byte[] b, int j, int je)
        {
            int n = ie - i, m = je - j, miss = 0;
            if (n < 4 || Math.Abs(n - m) > 1) return false;
            while (i < ie && j < je)
            {
                if (a[i] == b[j]) { i++; j++; continue; }
                if (++miss > 1) return false;
                if (i + 1 < ie && j + 1 < je && a[i + 1] == b[j] && a[i] == b[j + 1]) { i += 2; j += 2; }
                else if (n > m) i++;
                else if (n < m) j++;
                else { i++; j++; }
            }
            return true;
        }

        static double Word(byte[] q, int a, int b, Phrase p)
        {
            var s = 0.0;
            var n = b - a;
            for (var w = 0; w < p.From.Length; w++)
            {
                int from = p.From[w], to = p.To[w], size = to - from;
                if (size >= n && Starts(p.Bytes, from, q, a, b))
                {
                    if (size == n) return 100;
                    s = Math.Max(s, 80 - Math.Min(20, size - n));
                }
                else if (n > 1 && s < 45 && Contains(p.Bytes, from, to, q, a, b)) s = 45;
                else if (s < 32 && (Near(q, a, b, p.Bytes, from, to) || (size > n && Near(q, a, b, p.Bytes, from, from + n)))) s = 32;
            }
            return s;
        }

        static double Fuzzy(byte[] q, Phrase p)
        {
            var t = p.Bytes;
            int n = t.Length, m = q.Length;
            if (m < 2 || m > n) return 0;
            var i = 0;
            foreach (var b in t) if (i < m && b == q[i]) i++;
            if (i < m) return 0;
            const double low = -1e9;
            var prev = new double[n];
            for (var j = 0; j < n; j++) prev[j] = low;
            for (var k = 0; k < m; k++)
            {
                var cur = new double[n];
                var best = low;
                for (var j = 0; j < n; j++)
                {
                    cur[j] = low;
                    if (k > 0 && j > 1) best = Math.Max(best - 0.6, prev[j - 2] - 3);
                    if (t[j] != q[k]) continue;
                    var edge = j == 0 || t[j - 1] == 32;
                    if (k == 0) { cur[j] = edge ? 10 : low; continue; }
                    var joined = prev[Math.Max(0, j - 1)];
                    cur[j] = Math.Max(j > 0 && joined > low / 2 ? joined + 9 : low, best > low / 2 ? best + (edge ? 11 : 5) : low);
                }
                prev = cur;
            }
            var ratio = prev.Max() / (m * 10.0);
            return ratio < 0.42 ? 0 : 130 + 200 * Math.Min(1, ratio) - Math.Min(60, n) * 0.5;
        }

        static double Score(byte[] q, List<int> from, List<int> to, byte[] flat, Phrase p)
        {
            var t = p.Bytes;
            if (t.Length == 0) return 0;
            if (t.SequenceEqual(q)) return 1000;
            if (Starts(t, 0, q, 0, q.Length)) return 860 - Math.Min(80, t.Length - q.Length);
            if (flat.Length > 1 && p.Initials.SequenceEqual(flat)) return 800;
            for (var w = 1; w < p.From.Length; w++) if (Starts(t, p.From[w], q, 0, q.Length)) return 720 - (double)Math.Min(80, p.From[w]) - Math.Min(40, t.Length - q.Length) / 2.0;
            var sum = 0.0;
            var all = true;
            for (var r = 0; r < from.Count; r++) { var v = Word(q, from[r], to[r], p); if (v == 0) { all = false; break; } sum += v; }
            var s = all ? 380 + sum / from.Count * 2.4 - Math.Min(60, t.Length) / 2.0 : 0;
            if (flat.Length > 1 && p.Initials.Length > flat.Length && Starts(p.Initials, 0, flat, 0, flat.Length)) s = Math.Max(s, 560 - Math.Min(12, p.Initials.Length) * 8);
            return s > 0 ? s : Fuzzy(flat, p);
        }

        double Bonus(Entry e, HashSet<string> favorites, Dictionary<string, int> recent)
        {
            double b;
            Weights.TryGetValue(e.Item.category, out b);
            if (favorites.Contains(e.Item.id)) b += 45;
            if (Adaptive)
            {
                int r;
                double c;
                if (recent.TryGetValue(e.Item.id, out r)) b += Math.Max(4, 36 - r * 2);
                if (Usage.count.TryGetValue(e.Item.id, out c)) b += Math.Min(40, 10 * Math.Log(1 + c, 2));
            }
            return e.Item.old ? b - 110 : b;
        }

        public List<Row> Run(string query, int limit = 60)
        {
            string text;
            var category = Split(query, out text);
            var q = Encoding.UTF8.GetBytes(Phrase.Fold(text));
            var favorites = new HashSet<string>(Usage.favorites);
            var recent = new Dictionary<string, int>();
            for (var i = 0; i < Usage.recent.Count; i++) if (!recent.ContainsKey(Usage.recent[i])) recent[Usage.recent[i]] = i;
            if (q.Length == 0)
            {
                if (category == null) return new List<Row>();
                var l = History().Where(r => r.Category == category).ToList();
                var seen = new HashSet<string>(l.Select(r => r.Id));
                var rest = entries.Where(e => e.Item.category == category && !seen.Contains(e.Item.id) && e.Item.blocked == null && !e.Item.old).ToList();
                rest = rest.OrderBy(e => e.Name.Raw, Comparer<string>.Create(Natural)).ToList();
                return Explain(l.Concat(rest.Select(e => Make(e, null))).Take(limit).ToList());
            }
            var from = new List<int>();
            var to = new List<int>();
            Phrase.Split(q, from, to);
            var flat = q.Where(b => b != 32).ToArray();
            var hits = new List<Hit>();
            var broken = new List<Row>();
            var named = new Dictionary<string, int>();
            if (category == null)
            {
                foreach (var k in keys)
                {
                    var a = k.Value;
                    if (k.Key.SequenceEqual(q))
                    {
                        if (a.missing || !byId.ContainsKey(a.id)) broken.Add(new Row { Id = "alias:" + a.alias, Name = a.name, Category = Category(a.id), Detail = "Not found", Dim = true, Broken = true });
                        else named[a.id] = 2;
                    }
                    else if (k.Key.Length > q.Length && Starts(k.Key, 0, q, 0, q.Length) && !a.missing) named[a.id] = 1;
                }
            }
            for (var i = 0; i < entries.Count; i++)
            {
                var e = entries[i];
                if (category != null && e.Item.category != category) continue;
                var s = Score(q, from, to, flat, e.Name);
                string via = null;
                foreach (var a in e.Aliases) { var v = Score(q, from, to, flat, a) * 0.93; if (v > s) { s = v; via = a.Raw; } }
                if (s < 380 && from.Count > 1 && e.Context.Bytes.Length > 0)
                {
                    var sum = 0.0;
                    bool all = true, own = false;
                    for (var r = 0; r < from.Count; r++)
                    {
                        var n = Word(q, from[r], to[r], e.Name);
                        foreach (var a in e.Aliases) n = Math.Max(n, Word(q, from[r], to[r], a));
                        var w = Math.Max(n, Word(q, from[r], to[r], e.Context));
                        if (w < 40) { all = false; break; }
                        if (n >= 40) own = true;
                        sum += w;
                    }
                    if (all && own && 300 + sum / from.Count > s) { s = 300 + sum / from.Count; via = null; }
                }
                int mine;
                named.TryGetValue(e.Item.id, out mine);
                if (mine > 0) { s = Math.Max(s, 900); via = null; }
                if (s <= 0) continue;
                var exact = e.Name.Bytes.SequenceEqual(q) || e.Aliases.Any(a => a.Bytes.SequenceEqual(q));
                hits.Add(new Hit { Tier = mine == 2 ? 3 : e.Item.blocked != null ? 0 : exact ? 2 : 1, Score = s + Bonus(e, favorites, recent), At = i, Via = via });
            }
            hits.Sort((x, y) =>
            {
                if (x.Tier != y.Tier) return y.Tier.CompareTo(x.Tier);
                if (x.Score != y.Score) return y.Score.CompareTo(x.Score);
                Phrase a = entries[x.At].Name, b = entries[y.At].Name;
                if (a.Bytes.Length != b.Bytes.Length) return a.Bytes.Length.CompareTo(b.Bytes.Length);
                var c = string.CompareOrdinal(a.Raw, b.Raw);
                return c != 0 ? c : x.At.CompareTo(y.At);
            });
            return broken.Concat(Explain(hits.Take(limit).Select(h => Make(entries[h.At], h.Via)).ToList())).ToList();
        }

        public static string Category(string id) { var i = id.IndexOf(':'); return i < 0 ? id : id.Substring(0, i); }

        public List<Row> History(int limit = 40)
        {
            var seen = new HashSet<string>();
            return Usage.recent.Concat(Usage.favorites).Where(id => seen.Add(id) && byId.ContainsKey(id)).Select(id => Make(entries[byId[id]], null)).Take(limit).ToList();
        }

        public List<Row> Recents() { return Explain(History()); }

        Row Make(Entry e, string via)
        {
            var i = e.Item;
            return new Row { Id = i.id, Name = i.name, Category = i.category, Detail = i.blocked != null ? (i.absent ? "Needs " + i.blocked : "Not supported") : via ?? "", Dim = i.blocked != null, Audio = i.media == "audio" };
        }

        static string Tail(List<string> p, int n) { return string.Join(" / ", p.Skip(Math.Max(0, p.Count - n))); }

        List<Row> Explain(List<Row> rows)
        {
            foreach (var g in rows.Where(r => !r.Dim).GroupBy(r => Phrase.Fold(r.Name)).Select(g => g.ToList()).Where(g => g.Count > 1).ToList())
            {
                var presets = g.Where(r => r.Category == "preset").ToList();
                foreach (var r in g.Where(r => r.Category != "preset"))
                {
                    var same = g.Count(x => x.Category == r.Category);
                    var i = Find(r.Id);
                    r.Detail = same > 1 && r.Category != "transition" ? (i == null ? "" : i.sub ?? "") : r.Audio ? "Audio transition" : Kinds.ContainsKey(r.Category) ? Kinds[r.Category] : "";
                }
                var paths = presets.Select(r => { var i = Find(r.Id); return i == null || i.path == null ? new List<string>() : i.path; }).ToList();
                for (var n = 0; n < presets.Count; n++)
                {
                    var p = paths[n];
                    if (presets.Count == 1) { presets[n].Detail = p.LastOrDefault() ?? "Preset"; continue; }
                    var size = 1;
                    while (size < p.Count && paths.Where((x, k) => k != n && Tail(x, size) == Tail(p, size)).Any()) size++;
                    var twin = paths.Where((x, k) => k != n && x.SequenceEqual(p)).Any();
                    var found = Find(presets[n].Id);
                    presets[n].Detail = twin ? (p.LastOrDefault() ?? "") + " (" + (found == null || found.copy == 0 ? 1 : found.copy) + ")" : Tail(p, size);
                }
            }
            return rows;
        }
    }
}
