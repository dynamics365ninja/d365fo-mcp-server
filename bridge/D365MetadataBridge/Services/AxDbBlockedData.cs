using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace D365MetadataBridge.Services
{
    /// <summary>A table a query reads, as SQL Server resolved it, with the columns it really has.</summary>
    public sealed class AxDbResolvedTable
    {
        public string Name { get; }
        public IReadOnlyCollection<string> Columns { get; }
        public AxDbResolvedTable(string name, IReadOnlyCollection<string> columns) { Name = name; Columns = columns; }
    }

    /// <summary>
    /// Tables and columns the query action must not read. The connection is normally sysadmin and goes
    /// around D365FO security roles, so this list is what keeps sensitive rows from an agent that was
    /// talked into asking for them. It limits what can leak; it does not detect prompt injection.
    /// </summary>
    public sealed class AxDbBlockedData
    {
        private static readonly Regex Entry = new Regex(@"\A([A-Za-z0-9_*]+)(?:\.([A-Za-z0-9_*]+))?\z", RegexOptions.CultureInvariant);
        private readonly List<KeyValuePair<Regex, Regex?>> rules = new List<KeyValuePair<Regex, Regex?>>();

        /// <summary>The entries as configured, for the status action.</summary>
        public IReadOnlyList<string> Entries { get; }

        public AxDbBlockedData(string? list = null)
        {
            Entries = (list ?? "").Split(',').Select(e => e.Trim()).Where(e => e.Length > 0).ToList();
            foreach (var entry in Entries)
            {
                var match = Entry.Match(entry);
                if (!match.Success) throw new ArgumentException("Invalid blocked data entry: " + entry + ". Use TABLE or TABLE.COLUMN; * is a wildcard in either.");
                rules.Add(new KeyValuePair<Regex, Regex?>(Pattern(match.Groups[1].Value), match.Groups[2].Success ? Pattern(match.Groups[2].Value) : null));
            }
        }

        private static Regex Pattern(string name) => new Regex(@"\A" + Regex.Escape(name).Replace(@"\*", ".*") + @"\z",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Singleline);

        /// <summary>
        /// Refuses the statement when it reads blocked data. <paramref name="resolvedTables"/> are the names
        /// SQL Server resolved, not the ones written in the query: the server's collation accepts spellings
        /// (full-width letters, for one) that a comparison with the query text would miss.
        /// A column rule counts only for a table that has such a column, so *.EMAIL leaves the others alone.
        /// </summary>
        public void Check(string sql, IEnumerable<AxDbResolvedTable> resolvedTables)
        {
            var columns = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var table in resolvedTables)
                foreach (var rule in rules.Where(r => r.Key.IsMatch(table.Name)))
                {
                    if (rule.Value == null) throw Blocked("Table " + table.Name + " is blocked");
                    // Without its columns there is no telling whether the rule applies.
                    if (table.Columns.Count == 0) throw Blocked("The columns of " + table.Name + " could not be read, so it cannot be checked and is blocked");
                    columns.UnionWith(table.Columns.Where(c => rule.Value.IsMatch(c)));
                }
            if (columns.Count == 0) return;
            var problem = AxDbSqlPolicy.FindColumnUse(sql, columns);
            if (problem != null) throw Blocked(problem);
        }

        private static AxDbFailure Blocked(string reason) => new AxDbFailure("AXDB_DATA_BLOCKED", reason +
            " by the sql.blockedData setting. Do not look for another way to read this data; tell the user, who can change the setting.");
    }
}
