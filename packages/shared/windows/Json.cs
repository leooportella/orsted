using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;

namespace Orsted
{
    public static class Json
    {
        sealed class Reader
        {
            readonly string s;
            int i;
            public Reader(string text) { s = text; }

            static Exception Bad(int at) { return new FormatException("Invalid JSON at " + at); }
            void Space() { while (i < s.Length && (s[i] == ' ' || s[i] == '\n' || s[i] == '\r' || s[i] == '\t' || s[i] == '\uFEFF')) i++; }

            public object All() { var v = Value(0); Space(); if (i != s.Length) throw Bad(i); return v; }

            object Value(int depth)
            {
                if (depth > 100) throw Bad(i);
                Space();
                if (i >= s.Length) throw Bad(i);
                var c = s[i];
                if (c == '{')
                {
                    var d = new Dictionary<string, object>();
                    i++;
                    for (Space(); ; Space())
                    {
                        if (i < s.Length && s[i] == '}' && d.Count == 0) { i++; return d; }
                        if (i >= s.Length || s[i] != '"') throw Bad(i);
                        var k = Text();
                        Space();
                        if (i >= s.Length || s[i++] != ':') throw Bad(i);
                        d[k] = Value(depth + 1);
                        Space();
                        if (i >= s.Length) throw Bad(i);
                        var e = s[i++];
                        if (e == '}') return d;
                        if (e != ',') throw Bad(i);
                    }
                }
                if (c == '[')
                {
                    var l = new List<object>();
                    i++;
                    Space();
                    if (i < s.Length && s[i] == ']') { i++; return l; }
                    while (true)
                    {
                        l.Add(Value(depth + 1));
                        Space();
                        if (i >= s.Length) throw Bad(i);
                        var e = s[i++];
                        if (e == ']') return l;
                        if (e != ',') throw Bad(i);
                    }
                }
                if (c == '"') return Text();
                if (Word("true")) return true;
                if (Word("false")) return false;
                if (Word("null")) return null;
                var a = i;
                while (i < s.Length && "+-.0123456789eE".IndexOf(s[i]) >= 0) i++;
                var t = s.Substring(a, i - a);
                int n;
                long w;
                double x;
                if (int.TryParse(t, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out n)) return n;
                if (long.TryParse(t, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out w)) return w;
                if (double.TryParse(t, NumberStyles.Float, CultureInfo.InvariantCulture, out x)) return x;
                throw Bad(a);
            }

            bool Word(string w) { if (string.CompareOrdinal(s, i, w, 0, w.Length) != 0) return false; i += w.Length; return true; }

            string Text()
            {
                var from = ++i;
                while (i < s.Length && s[i] != '"' && s[i] != '\\') i++;
                if (i < s.Length && s[i] == '"') return s.Substring(from, i++ - from);
                var o = new StringBuilder(s, from, i - from, Math.Max(16, i - from + 16));
                while (true)
                {
                    if (i >= s.Length) throw Bad(i);
                    var c = s[i++];
                    if (c == '"') return o.ToString();
                    if (c != '\\') { o.Append(c); continue; }
                    if (i >= s.Length) throw Bad(i);
                    c = s[i++];
                    var k = "bfnrt".IndexOf(c);
                    if (k >= 0) o.Append("\b\f\n\r\t"[k]);
                    else if (c == 'u')
                    {
                        int h;
                        if (i + 4 > s.Length || !int.TryParse(s.Substring(i, 4), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out h)) throw Bad(i);
                        o.Append((char)h);
                        i += 4;
                    }
                    else o.Append(c);
                }
            }
        }

        public static object Any(string s) { return new Reader(s).All(); }
        public static Dictionary<string, object> Read(string s) { return Any(s) as Dictionary<string, object>; }
        public static T Parse<T>(string s) { return To<T>(Any(s)); }
        public static T To<T>(object v) { var o = Make(typeof(T), v); return o == null ? default(T) : (T)o; }

        static object Make(Type t, object v)
        {
            if (v == null) return null;
            t = Nullable.GetUnderlyingType(t) ?? t;
            if (t.IsInstanceOfType(v)) return v;
            if (t == typeof(string) || t == typeof(bool)) return null;
            if (t.IsPrimitive) { if (v is string || v is bool || !(v is IConvertible)) return null; try { return Convert.ChangeType(v, t, CultureInfo.InvariantCulture); } catch (OverflowException) { return null; } }
            var l = v as List<object>;
            if (l != null)
            {
                if (t.IsArray) { var e = t.GetElementType(); var a = Array.CreateInstance(e, l.Count); for (var i = 0; i < l.Count; i++) { var x = Make(e, l[i]); if (x != null) a.SetValue(x, i); } return a; }
                if (t.IsGenericType && t.GetGenericTypeDefinition() == typeof(List<>)) { var e = t.GetGenericArguments()[0]; var r = (IList)Activator.CreateInstance(t); foreach (var x in l) { var y = Make(e, x); if (y != null) r.Add(y); } return r; }
                return null;
            }
            var d = v as Dictionary<string, object>;
            if (d == null) return null;
            if (t.IsGenericType && t.GetGenericTypeDefinition() == typeof(Dictionary<,>)) { var e = t.GetGenericArguments()[1]; var r = (IDictionary)Activator.CreateInstance(t); foreach (var x in d) { var y = Make(e, x.Value); if (y != null) r[x.Key] = y; } return r; }
            var o = Activator.CreateInstance(t);
            foreach (var f in Fields(t)) { object x; if (!d.TryGetValue(Name(f), out x)) continue; var y = Make(f.FieldType, x); if (y != null) f.SetValue(o, y); else if (x == null && !f.FieldType.IsValueType) f.SetValue(o, null); }
            return o;
        }

        static readonly Dictionary<Type, FieldInfo[]> known = new Dictionary<Type, FieldInfo[]>();
        static FieldInfo[] Fields(Type t) { lock (known) { FieldInfo[] f; if (!known.TryGetValue(t, out f)) known[t] = f = t.GetFields(BindingFlags.Public | BindingFlags.Instance).Where(x => !x.IsInitOnly).ToArray(); return f; } }
        static string Name(FieldInfo f) { return f.Name.TrimEnd('_'); }

        public static string Write(object v, bool pretty = false) { var o = new StringBuilder(); Put(o, v, pretty ? 0 : -1); return o.ToString(); }

        static void Break(StringBuilder o, int level) { if (level >= 0) o.Append('\n').Append(' ', level * 2); }

        static void Put(StringBuilder o, object v, int level)
        {
            var next = level < 0 ? -1 : level + 1;
            if (v == null) o.Append("null");
            else if (v is string) Quote(o, (string)v);
            else if (v is bool) o.Append((bool)v ? "true" : "false");
            else if (v is double || v is float) { var x = Convert.ToDouble(v); o.Append(double.IsNaN(x) || double.IsInfinity(x) ? "null" : x.ToString("R", CultureInfo.InvariantCulture)); }
            else if (v.GetType().IsPrimitive || v is decimal) o.Append(Convert.ToString(v, CultureInfo.InvariantCulture));
            else if (v is IDictionary) Object(o, ((IDictionary)v).Keys.Cast<object>().Select(k => new KeyValuePair<string, object>(Convert.ToString(k, CultureInfo.InvariantCulture), ((IDictionary)v)[k])), level, next);
            else if (v is IEnumerable)
            {
                var first = true;
                o.Append('[');
                foreach (var x in (IEnumerable)v) { if (!first) o.Append(','); first = false; Break(o, next); Put(o, x, next); }
                if (!first) Break(o, level);
                o.Append(']');
            }
            else Object(o, Fields(v.GetType()).Select(f => new KeyValuePair<string, object>(Name(f), f.GetValue(v))), level, next);
        }

        static void Object(StringBuilder o, IEnumerable<KeyValuePair<string, object>> l, int level, int next)
        {
            var first = true;
            o.Append('{');
            foreach (var x in l) { if (!first) o.Append(','); first = false; Break(o, next); Quote(o, x.Key); o.Append(level < 0 ? ":" : ": "); Put(o, x.Value, next); }
            if (!first) Break(o, level);
            o.Append('}');
        }

        static void Quote(StringBuilder o, string s)
        {
            o.Append('"');
            foreach (var c in s)
            {
                if (c == '"' || c == '\\') o.Append('\\').Append(c);
                else if (c == '\n') o.Append("\\n");
                else if (c < 32 || c == '\u2028' || c == '\u2029' || char.IsSurrogate(c)) o.Append("\\u").Append(((int)c).ToString("x4"));
                else o.Append(c);
            }
            o.Append('"');
        }

        public static Dictionary<string, object> Of(params object[] kv) { var d = new Dictionary<string, object>(); for (var i = 0; i < kv.Length; i += 2) d[(string)kv[i]] = kv[i + 1]; return d; }
        public static object Get(this Dictionary<string, object> d, string k) { object v; return d != null && d.TryGetValue(k, out v) ? v : null; }
        public static string Text(this Dictionary<string, object> d, string k) { return d.Get(k) as string; }
        public static bool Flag(this Dictionary<string, object> d, string k) { var v = d.Get(k); return v is bool && (bool)v; }
        public static double Number(this Dictionary<string, object> d, string k, double none = 0) { var v = d.Get(k); return v == null || v is string || v is bool || !(v is IConvertible) ? none : Convert.ToDouble(v, CultureInfo.InvariantCulture); }
        public static Dictionary<string, object> Child(this Dictionary<string, object> d, string k) { return d.Get(k) as Dictionary<string, object>; }
        public static List<object> List(this Dictionary<string, object> d, string k) { return d.Get(k) as List<object> ?? new List<object>(); }

        public static void Save(string file, object v, bool pretty = false)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            var t = file + "." + Process.GetCurrentProcess().Id + ".tmp";
            File.WriteAllText(t, Write(v, pretty), new UTF8Encoding(false));
            if (File.Exists(file)) File.Replace(t, file, null); else File.Move(t, file);
        }
    }
}
