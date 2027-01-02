using System;
using System.Collections.Generic;
using System.Linq;
using D365MetadataBridge.Models;
using Microsoft.Dynamics.AX.Metadata.MetaModel;
using Microsoft.Dynamics.AX.Metadata.Providers;
using Microsoft.Dynamics.AX.Metadata.Storage;

namespace D365MetadataBridge.Services
{
    /// <summary>
    /// Reads D365FO metadata using Microsoft's official IMetadataProvider API.
    /// Uses CreateDiskProvider (standalone mode, no VS/instrumentation dependency).
    /// </summary>
    public class MetadataReadService
    {
        private IMetadataProvider _provider;
        private readonly string _packagesPath;
        private readonly string? _referencePackagesPath;
        private readonly string[] _additionalPackagesPaths;
        private IMetadataProvider? _referenceProvider;

        /// <summary>
        /// What MetadataWriteService writes through: _provider itself, unless additional roots are
        /// configured. A writable DiskProvider creates an empty XppMetadata tree in every package it
        /// opens, and those roots must not be touched. So reads then use a ReadOnly provider over all
        /// roots, and writes one that spans the primary and reference roots only.
        /// </summary>
        private IMetadataProvider _writeProvider;

        /// <summary>
        /// Exposes the current provider for MetadataWriteService initialization.
        /// </summary>
        public IMetadataProvider Provider => _writeProvider;

        /// <summary>
        /// Optional callback invoked after RefreshProvider() so the write service can stay in sync.
        /// </summary>
        public Action<IMetadataProvider>? OnProviderRefreshed { get; set; }

        /// <summary>
        /// Initializes the metadata read service.
        /// </summary>
        /// <param name="packagesPath">Primary packages path (custom packages in UDE, or standard PackagesLocalDirectory).</param>
        /// <param name="referencePackagesPath">
        /// Optional secondary packages path (UDE: Microsoft FrameworkDirectory).
        /// When provided, all read operations fall back to this provider if the primary
        /// does not contain the requested object — enabling resolution of both custom
        /// and Microsoft-shipped metadata in UDE environments.
        /// </param>
        /// <param name="additionalPackagesPaths">
        /// Read-only roots of other repositories, searched after the primary path and before
        /// the reference path. The first root that holds a package wins.
        /// </param>
        public MetadataReadService(string packagesPath, string? referencePackagesPath = null, IEnumerable<string>? additionalPackagesPaths = null)
        {
            _additionalPackagesPaths = additionalPackagesPaths?.ToArray() ?? Array.Empty<string>();
            _packagesPath = packagesPath;
            _referencePackagesPath = referencePackagesPath;
            // Use DiskProvider (standalone mode) — avoids .NET Framework EventDescriptor dependency
            var factory = new MetadataProviderFactory();
            _provider = CreatePrimaryProvider(factory, packagesPath, SecondaryPaths(), HasAdditionalPaths);
            _writeProvider = CreateWriteProvider(factory);
            Console.Error.WriteLine($"[MetadataService] Initialized via DiskProvider: {packagesPath}");

            var secondary = SecondaryPaths();
            if (secondary.Length > 0)
            {
                try
                {
                    _referenceProvider = CreatePrimaryProvider(factory, secondary[0], secondary.Skip(1).ToArray(), HasAdditionalPaths);
                    Console.Error.WriteLine($"[MetadataService] Reference DiskProvider: {string.Join(" + ", secondary)}");
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"[WARN] Failed to initialize reference DiskProvider at '{string.Join(" + ", secondary)}': {ex.Message}");
                }
            }
        }

        private bool HasAdditionalPaths => _additionalPackagesPaths.Length > 0;

        private IMetadataProvider CreateWriteProvider(MetadataProviderFactory factory) =>
            !HasAdditionalPaths ? _provider
                : CreatePrimaryProvider(factory, _packagesPath, _referencePackagesPath == null ? Array.Empty<string>() : new[] { _referencePackagesPath });

        /// <summary>Every root after the primary one, in lookup order: additional roots, then the reference path.</summary>
        private string[] SecondaryPaths() =>
            _referencePackagesPath == null
                ? _additionalPackagesPaths
                : _additionalPackagesPaths.Concat(new[] { _referencePackagesPath }).ToArray();

        /// <summary>
        /// Builds the primary DiskProvider. When a reference (standard/Microsoft) packages
        /// path or additional roots are configured, the provider spans ALL roots so that WRITE operations can
        /// resolve a STANDARD base object — e.g. creating an extension of a standard enum.
        /// A single-root provider over only the custom path cannot, which made
        /// createObject(enum-extension of a standard base) throw "The given key was not
        /// present in the dictionary".
        ///
        /// Defensive: if the multi-root configuration is unavailable on this platform the
        /// method falls back to the single-path provider, so the working read path is never
        /// regressed (worst case = prior behaviour).
        /// </summary>
        private static IMetadataProvider CreatePrimaryProvider(MetadataProviderFactory factory, string primaryPath, string[] secondaryPaths, bool readOnly = false)
        {
            // The disk provider ignores a missing folder without a word, so it is left out here.
            var existing = secondaryPaths.Where(p => !string.IsNullOrEmpty(p) && System.IO.Directory.Exists(p)).ToArray();
            if (existing.Length > 0 || readOnly)
            {
                try
                {
                    var config = new Microsoft.Dynamics.AX.Metadata.Storage.DiskProvider.DiskProviderConfiguration
                    {
                        MetadataPath = primaryPath,
                        IncludeStatic = true,
                        ReadOnly = readOnly,
                    };
                    foreach (var path in existing) config.AddMetadataPath(path);
                    var combined = factory.CreateDiskProvider(config);
                    Console.Error.WriteLine($"[MetadataService] DiskProvider spans {existing.Length + 1} roots ({(readOnly ? "read-only" : "writes can resolve standard bases")}): {primaryPath} + {string.Join(" + ", existing)}");
                    return combined;
                }
                catch (Exception ex) when (!readOnly)
                {
                    Console.Error.WriteLine($"[WARN] Combined DiskProvider failed ({ex.Message}) — using single-path provider: {primaryPath}");
                }
            }
            return factory.CreateDiskProvider(primaryPath);
        }

        /// <summary>
        /// Returns the first IMetadataProvider for which <paramref name="exists"/> returns true.
        /// Checks the primary provider first, then the reference provider (UDE fallback).
        /// Returns null only when neither provider contains the requested object.
        /// </summary>
        private IMetadataProvider? PickProvider(Func<IMetadataProvider, bool> exists)
        {
            // The catch has to stay: the primary provider legitimately throws for
            // an object only the reference (UDE) provider carries, and swallowing
            // that is exactly what makes the fallback work.
            //
            // What must NOT stay is swallowing it when nobody could answer. Every
            // caller maps a null from here to "Object not found" (-32001), so a
            // provider that threw — a metamodel mismatch, a TypeLoadException, an
            // unreadable model — was reported to the agent as "that object does
            // not exist". An agent told an object is absent creates it, and now
            // there are two. So: remember the failure, and surface it only when
            // neither provider said yes.
            Exception? firstFailure = null;
            try { if (exists(_provider)) return _provider; }
            catch (Exception ex) { firstFailure = ex; }

            if (_referenceProvider != null)
            {
                try { if (exists(_referenceProvider)) return _referenceProvider; }
                catch (Exception ex) { firstFailure ??= ex; }
            }

            if (firstFailure != null)
            {
                Console.Error.WriteLine(
                    $"[ERROR] MetadataReadService: provider lookup failed - {firstFailure.GetType().Name}: {firstFailure.Message}");
                throw new InvalidOperationException(
                    $"Metadata provider could not answer the lookup ({firstFailure.GetType().Name}: {firstFailure.Message}). " +
                    "This is a provider failure, NOT a missing object - do not treat it as 'does not exist'.",
                    firstFailure);
            }

            return null;
        }

        /// <summary>
        /// PickProvider for a site that deliberately probes SEVERAL object kinds.
        ///
        /// PickProvider throws when a provider fails, so "not found" can never be
        /// confused with "could not look" — correct for a single-kind lookup. But
        /// GetMethodSource tries Classes then Tables, and GetCompletionMembers does
        /// the same: there, a throw on the first kind used to abort the call before
        /// the kind that would have answered was ever tried. So the failure is
        /// captured and handed back to the caller, which surfaces it only if every
        /// probe missed.
        /// </summary>
        private IMetadataProvider? PickProviderTolerant(Func<IMetadataProvider, bool> exists, ref Exception? firstFailure)
        {
            try { return PickProvider(exists); }
            catch (Exception ex) { firstFailure ??= ex; return null; }
        }

        // ========================
        // WRITE-SUPPORT: Validate / Resolve / Refresh
        // ========================

        /// <summary>
        /// Re-creates the DiskProvider so newly written files are picked up.
        /// Notifies the write service via OnProviderRefreshed callback.
        /// </summary>
        public object RefreshProvider()
        {
            var sw = System.Diagnostics.Stopwatch.StartNew();
            var factory = new MetadataProviderFactory();
            var previous = _provider;
            var previousWrite = _writeProvider;
            _provider = CreatePrimaryProvider(factory, _packagesPath, SecondaryPaths(), HasAdditionalPaths);
            _writeProvider = CreateWriteProvider(factory);
            // Hand the new provider over BEFORE releasing the old one, so nothing is
            // holding a provider that is about to be disposed.
            OnProviderRefreshed?.Invoke(_writeProvider);
            // Every write auto-refreshes (HandleWrite refreshAfterSuccess), so a long
            // authoring session builds one DiskProvider per write. Dropping the old one
            // on the floor kept its file handles and per-package metadata caches alive
            // over the whole PackagesLocalDirectory until GC felt like it — the bridge
            // grew until it stopped answering, which is the state the client sees as a
            // wedged process.
            DisposeProvider(previous);
            if (!ReferenceEquals(previousWrite, previous)) DisposeProvider(previousWrite);
            sw.Stop();
            Console.Error.WriteLine($"[MetadataService] Provider refreshed in {sw.ElapsedMilliseconds}ms");
            return new { refreshed = true, elapsedMs = sw.ElapsedMilliseconds };
        }

        /// <summary>
        /// Releases a superseded provider. Whether DiskProvider implements IDisposable
        /// varies across metamodel versions, so this asks rather than assumes; a failure
        /// to release is logged and swallowed because the replacement is already live and
        /// the refresh itself succeeded.
        /// </summary>
        private static void DisposeProvider(IMetadataProvider? provider)
        {
            if (provider is not IDisposable disposable) return;
            try { disposable.Dispose(); }
            catch (Exception ex) { Console.Error.WriteLine($"[WARN] Failed to dispose superseded metadata provider: {ex.Message}"); }
        }

        /// <summary>
        /// Asks IMetadataProvider to read back an object that was just written to disk.
        /// Returns field/method counts and a success flag — proves the XML is well-formed
        /// and the metadata API can consume it.
        /// </summary>
        public object? ValidateObject(string objectType, string objectName)
        {
            try
            {
                switch (objectType.ToLowerInvariant())
                {
                    case "table":
                        if (!_provider.Tables.Exists(objectName)) return new { valid = false, reason = $"Table '{objectName}' not found by IMetadataProvider after refresh" };
                        var t = _provider.Tables.Read(objectName);
                        return new { valid = true, objectType, objectName, fieldCount = t?.Fields?.Count ?? 0, methodCount = t?.Methods?.Count ?? 0, indexCount = t?.Indexes?.Count ?? 0 };

                    // Extensions live in their OWN provider collection, keyed by the dotted
                    // "Base.ModelExtension" name. Tables/Forms are keyed by plain names, so
                    // looking an extension up there always misses — a false negative on every
                    // extension write, regardless of refresh.
                    case "table-extension":
                    {
                        var tx = _provider.TableExtensions.Read(objectName);
                        if (tx == null) return new { valid = false, reason = $"TableExtension '{objectName}' not found by IMetadataProvider after refresh" };
                        int txMethods = 0;
                        try { dynamic dtx = tx; if (dtx?.Methods != null) foreach (var _ in dtx.Methods) txMethods++; } catch { }
                        return new { valid = true, objectType, objectName, fieldCount = tx.Fields?.Count ?? 0, methodCount = txMethods, indexCount = tx.Indexes?.Count ?? 0 };
                    }

                    case "class":
                    case "class-extension":
                        if (!_provider.Classes.Exists(objectName)) return new { valid = false, reason = $"Class '{objectName}' not found by IMetadataProvider after refresh" };
                        var c = _provider.Classes.Read(objectName);
                        return new { valid = true, objectType, objectName, fieldCount = 0, methodCount = c?.Methods?.Count ?? 0, indexCount = 0 };

                    case "enum":
                        if (!_provider.Enums.Exists(objectName)) return new { valid = false, reason = $"Enum '{objectName}' not found by IMetadataProvider after refresh" };
                        var en = _provider.Enums.Read(objectName);
                        int valueCount = 0;
                        try { dynamic den = en; if (den?.Values != null) foreach (var _ in den.Values) valueCount++; } catch { }
                        return new { valid = true, objectType, objectName, fieldCount = 0, methodCount = 0, valueCount, indexCount = 0 };

                    case "edt":
                        if (!_provider.Edts.Exists(objectName)) return new { valid = false, reason = $"EDT '{objectName}' not found by IMetadataProvider after refresh" };
                        return new { valid = true, objectType, objectName };

                    case "form":
                        if (!_provider.Forms.Exists(objectName)) return new { valid = false, reason = $"Form '{objectName}' not found by IMetadataProvider after refresh" };
                        return new { valid = true, objectType, objectName };

                    case "form-extension":
                        if (_provider.FormExtensions.Read(objectName) == null) return new { valid = false, reason = $"FormExtension '{objectName}' not found by IMetadataProvider after refresh" };
                        return new { valid = true, objectType, objectName };

                    case "query":
                        if (!_provider.Queries.Exists(objectName)) return new { valid = false, reason = $"Query '{objectName}' not found by IMetadataProvider after refresh" };
                        return new { valid = true, objectType, objectName };

                    case "view":
                        if (!_provider.Views.Exists(objectName)) return new { valid = false, reason = $"View '{objectName}' not found by IMetadataProvider after refresh" };
                        return new { valid = true, objectType, objectName };

                    case "report":
                        if (!_provider.Reports.Exists(objectName)) return new { valid = false, reason = $"Report '{objectName}' not found by IMetadataProvider after refresh" };
                        return new { valid = true, objectType, objectName };

                    case "menu":
                        if (!_provider.Menus.Exists(objectName)) return new { valid = false, reason = $"Menu '{objectName}' not found by IMetadataProvider after refresh" };
                        return new { valid = true, objectType, objectName };

                    case "menu-item-display":
                        if (!_provider.MenuItemDisplays.Exists(objectName)) return new { valid = false, reason = $"MenuItemDisplay '{objectName}' not found by IMetadataProvider after refresh" };
                        return new { valid = true, objectType, objectName };

                    case "menu-item-action":
                        if (!_provider.MenuItemActions.Exists(objectName)) return new { valid = false, reason = $"MenuItemAction '{objectName}' not found by IMetadataProvider after refresh" };
                        return new { valid = true, objectType, objectName };

                    case "menu-item-output":
                        if (!_provider.MenuItemOutputs.Exists(objectName)) return new { valid = false, reason = $"MenuItemOutput '{objectName}' not found by IMetadataProvider after refresh" };
                        return new { valid = true, objectType, objectName };

                    case "security-privilege":
                        if (!_provider.SecurityPrivileges.Exists(objectName)) return new { valid = false, reason = $"SecurityPrivilege '{objectName}' not found by IMetadataProvider after refresh" };
                        return new { valid = true, objectType, objectName };

                    case "security-duty":
                        if (!_provider.SecurityDuties.Exists(objectName)) return new { valid = false, reason = $"SecurityDuty '{objectName}' not found by IMetadataProvider after refresh" };
                        return new { valid = true, objectType, objectName };

                    case "security-role":
                        if (!_provider.SecurityRoles.Exists(objectName)) return new { valid = false, reason = $"SecurityRole '{objectName}' not found by IMetadataProvider after refresh" };
                        return new { valid = true, objectType, objectName };

                    default:
                        // Types the bridge can't read back yet (label, resource, tile, kpi, …):
                        // not an error — the file was already written. Caller logs this at debug.
                        return new { valid = false, reason = $"validation-unsupported: {objectType}" };
                }
            }
            catch (Exception ex)
            {
                return new { valid = false, reason = $"IMetadataProvider threw an exception reading {objectType}/{objectName}: {ex.Message}" };
            }
        }

        /// <summary>
        /// Uses IMetadataProvider to check if a given object name exists, and returns
        /// the model name it belongs to. Useful for modify_d365fo_file to locate objects
        /// without depending on the SQLite index.
        /// </summary>
        public object? ResolveObjectInfo(string objectType, string objectName)
        {
            try
            {
                switch (objectType.ToLowerInvariant())
                {
                    case "table":
                    {
                        var prov = PickProvider(p => p.Tables.Exists(objectName));
                        if (prov == null) return null;
                        string? model = null;
                        try { var mi = prov.Tables.GetModelInfo(objectName); if (mi?.Count > 0) model = mi.First().Name; } catch { }
                        return new { exists = true, objectType, objectName, model };
                    }
                    // Probed against TableExtensions/FormExtensions, not Tables/Forms — see
                    // the note in ValidateObject: the dotted extension name is never a key
                    // in the base collection, so probing there never resolves an extension.
                    case "table-extension":
                    {
                        var prov = PickProvider(p => p.TableExtensions.Read(objectName) != null);
                        if (prov == null) return null;
                        string? model = null;
                        try { var mi = prov.TableExtensions.GetModelInfo(objectName); if (mi?.Count > 0) model = mi.First().Name; } catch { }
                        return new { exists = true, objectType, objectName, model };
                    }
                    case "class":
                    case "class-extension":
                    {
                        var prov = PickProvider(p => p.Classes.Exists(objectName));
                        if (prov == null) return null;
                        string? model = null;
                        try { var mi = prov.Classes.GetModelInfo(objectName); if (mi?.Count > 0) model = mi.First().Name; } catch { }
                        return new { exists = true, objectType, objectName, model };
                    }
                    case "enum":
                    {
                        var prov = PickProvider(p => p.Enums.Exists(objectName));
                        if (prov == null) return null;
                        string? model = null;
                        try { var mi = prov.Enums.GetModelInfo(objectName); if (mi?.Count > 0) model = mi.First().Name; } catch { }
                        return new { exists = true, objectType, objectName, model };
                    }
                    case "edt":
                    {
                        var prov = PickProvider(p => p.Edts.Exists(objectName));
                        if (prov == null) return null;
                        string? model = null;
                        try { var mi = prov.Edts.GetModelInfo(objectName); if (mi?.Count > 0) model = mi.First().Name; } catch { }
                        return new { exists = true, objectType, objectName, model };
                    }
                    case "form":
                    {
                        var prov = PickProvider(p => p.Forms.Exists(objectName));
                        if (prov == null) return null;
                        string? model = null;
                        try { var mi = prov.Forms.GetModelInfo(objectName); if (mi?.Count > 0) model = mi.First().Name; } catch { }
                        return new { exists = true, objectType, objectName, model };
                    }
                    case "form-extension":
                    {
                        var prov = PickProvider(p => p.FormExtensions.Read(objectName) != null);
                        if (prov == null) return null;
                        string? model = null;
                        try { var mi = prov.FormExtensions.GetModelInfo(objectName); if (mi?.Count > 0) model = mi.First().Name; } catch { }
                        return new { exists = true, objectType, objectName, model };
                    }
                    case "query":
                    {
                        var prov = PickProvider(p => p.Queries.Exists(objectName));
                        if (prov == null) return null;
                        string? model = null;
                        try { var mi = prov.Queries.GetModelInfo(objectName); if (mi?.Count > 0) model = mi.First().Name; } catch { }
                        return new { exists = true, objectType, objectName, model };
                    }
                    case "view":
                    {
                        var prov = PickProvider(p => p.Views.Exists(objectName));
                        if (prov == null) return null;
                        string? model = null;
                        try { var mi = prov.Views.GetModelInfo(objectName); if (mi?.Count > 0) model = mi.First().Name; } catch { }
                        return new { exists = true, objectType, objectName, model };
                    }
                    case "report":
                    {
                        var prov = PickProvider(p => p.Reports.Exists(objectName));
                        if (prov == null) return null;
                        string? model = null;
                        try { var mi = prov.Reports.GetModelInfo(objectName); if (mi?.Count > 0) model = mi.First().Name; } catch { }
                        return new { exists = true, objectType, objectName, model };
                    }
                    default:
                        return null;
                }
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"[WARN] ResolveObjectInfo({objectType}, {objectName}): {ex.Message}");
                return null;
            }
        }

        // ========================
        // TABLE
        // ========================
        public TableInfoModel? ReadTable(string tableName)
        {
            var prov = PickProvider(p => p.Tables.Exists(tableName));
            if (prov == null) return null;
            var table = prov.Tables.Read(tableName);
            if (table == null) return null;

            var result = new TableInfoModel
            {
                Name = table.Name,
                Label = Safe(() => table.Label),
                DeveloperDocumentation = Safe(() => table.DeveloperDocumentation),
                TableGroup = Safe(() => table.TableGroup.ToString()),
                TableType = Safe(() => table.TableType.ToString()),
                CacheLookup = Safe(() => table.CacheLookup.ToString()),
                ClusteredIndex = Safe(() => table.ClusteredIndex),
                PrimaryIndex = Safe(() => table.PrimaryIndex),
                Extends = Safe(() => table.Extends),
                SaveDataPerCompany = Safe(() => table.SaveDataPerCompany.ToString()),
                SubscriberAccessLevel = Safe(() => AccessGrantText.Describe(table.SubscriberAccessLevel)),
                AllowRowVersionChangeTracking = Safe(() => table.AllowRowVersionChangeTracking.ToString()),
                SupportInheritance = Safe(() => table.SupportInheritance.ToString()),
                InstanceRelationType = Safe(() => table.InstanceRelationType),
            };

            try { var mi = prov.Tables.GetModelInfo(tableName); if (mi?.Count > 0) result.Model = mi.First().Name; } catch { }

            try { foreach (var f in table.Fields) result.Fields.Add(MapField(f, prov)); } catch (Exception ex) { Warn("fields", tableName, ex); }
            try { foreach (var g in table.FieldGroups) { var gm = new FieldGroupModel { Name = g.Name, Label = Safe(() => g.Label) }; try { foreach (var f in g.Fields) gm.Fields.Add(Safe(() => f.DataField) ?? f.Name); } catch { } result.FieldGroups.Add(gm); } } catch (Exception ex) { Warn("fieldGroups", tableName, ex); }
            try { foreach (var i in table.Indexes) { var im = new IndexInfoModel { Name = i.Name, AllowDuplicates = IsYes(() => i.AllowDuplicates), AlternateKey = IsYes(() => i.AlternateKey) }; try { foreach (var f in i.Fields) im.Fields.Add(new IndexFieldModel { DataField = Safe(() => f.DataField) ?? f.Name, IncludedColumn = IsYes(() => f.IncludedColumn) }); } catch { } result.Indexes.Add(im); } } catch (Exception ex) { Warn("indexes", tableName, ex); }

            try
            {
                foreach (var r in table.Relations)
                {
                    var rm = new RelationInfoModel
                    {
                        Name = r.Name,
                        RelatedTable = Safe(() => r.RelatedTable) ?? "",
                        Cardinality = Safe(() => r.Cardinality.ToString()),
                        RelatedTableCardinality = Safe(() => r.RelatedTableCardinality.ToString()),
                    };
                    try
                    {
                        foreach (var c in r.Constraints)
                        {
                            var cm = new RelationConstraintModel();
                            if (c is AxTableRelationConstraintField fc) { cm.Field = fc.Field; cm.RelatedField = fc.RelatedField; }
                            else if (c is AxTableRelationConstraintFixed xc) { cm.Field = xc.Field; cm.Value = xc.Value.ToString(); }
                            rm.Constraints.Add(cm);
                        }
                    }
                    catch { }
                    result.Relations.Add(rm);
                }
            }
            catch (Exception ex) { Warn("relations", tableName, ex); }

            try { if (table.Methods != null) foreach (var m in table.Methods) result.Methods.Add(new MethodInfoModel { Name = m.Name, Source = Safe(() => m.Source) }); } catch (Exception ex) { Warn("methods", tableName, ex); }

            return result;
        }

        // ========================
        // CLASS
        // ========================
        public ClassInfoModel? ReadClass(string className)
        {
            var prov = PickProvider(p => p.Classes.Exists(className));
            if (prov == null) return null;
            var cls = prov.Classes.Read(className);
            if (cls == null) return null;

            var result = new ClassInfoModel
            {
                Name = cls.Name,
                IsAbstract = cls.IsAbstract,
                IsFinal = cls.IsFinal,
                IsStatic = cls.IsStatic,
                Extends = Safe(() => cls.Extends),
                Declaration = Safe(() => cls.Declaration),
            };

            try { var mi = prov.Classes.GetModelInfo(className); if (mi?.Count > 0) result.Model = mi.First().Name; } catch { }

            // Methods from cls.Methods (KeyedObjectCollection<AxMethod>) — the actual methods with source
            // Note: cls.SourceCode.Methods is AxMethodPropertyCollection (empty for disk reads) — DON'T use it
            try
            {
                if (cls.Methods != null)
                {
                    foreach (var method in cls.Methods)
                    {
                        result.Methods.Add(new MethodInfoModel
                        {
                            Name = method.Name,
                            Source = Safe(() => method.Source),
                        });
                    }
                }
            }
            catch (Exception ex) { Warn("methods", className, ex); }

            return result;
        }

        // ========================
        // METHOD SOURCE
        // ========================
        public MethodSourceModel GetMethodSource(string className, string methodName)
        {
            var result = new MethodSourceModel { ClassName = className, MethodName = methodName };

            // Class then table, on purpose: a provider failure on the first kind
            // must not decide the answer for the second. See PickProviderTolerant.
            Exception? probeFailure = null;

            // Try class first (checks primary then reference provider)
            var classProv = PickProviderTolerant(p => p.Classes.Exists(className), ref probeFailure);
            if (classProv != null)
            {
                var cls = classProv.Classes.Read(className);
                if (cls != null)
                {
                    if (string.Equals(methodName, "classDeclaration", StringComparison.OrdinalIgnoreCase))
                    {
                        result.Source = cls.Declaration;
                        result.Found = result.Source != null;
                        return result;
                    }

                    try
                    {
                        if (cls.Methods != null)
                        {
                            foreach (var method in cls.Methods)
                            {
                                if (string.Equals(method.Name, methodName, StringComparison.OrdinalIgnoreCase))
                                {
                                    result.MethodName = method.Name;
                                    result.Source = method.Source;
                                    result.Found = true;
                                    return result;
                                }
                            }
                        }
                    }
                    catch { }
                }
            }

            // Try table (checks primary then reference provider)
            var tableProv = PickProviderTolerant(p => p.Tables.Exists(className), ref probeFailure);
            if (tableProv != null)
            {
                var table = tableProv.Tables.Read(className);
                if (table?.Methods != null)
                {
                    try
                    {
                        foreach (var method in table.Methods)
                        {
                            if (string.Equals(method.Name, methodName, StringComparison.OrdinalIgnoreCase))
                            {
                                result.MethodName = method.Name;
                                result.Source = method.Source;
                                result.Found = true;
                                return result;
                            }
                        }
                    }
                    catch { }
                }
            }

            // Nothing matched. If a provider FAILED along the way, that — not
            // "no such method" — is the honest answer: reporting a lookup that
            // could not run as an absent method is how an agent ends up writing
            // a method that already exists.
            if (!result.Found && probeFailure != null)
            {
                throw new InvalidOperationException(
                    $"Metadata provider could not answer the lookup for '{className}.{methodName}' " +
                    $"({probeFailure.GetType().Name}: {probeFailure.Message}). This is a provider " +
                    "failure, NOT a missing method.",
                    probeFailure);
            }

            return result;
        }

        // ========================
        // ENUM
        // ========================
        public EnumInfoModel? ReadEnum(string enumName)
        {
            var prov = PickProvider(p => p.Enums.Exists(enumName));
            if (prov == null) return null;
            var e = prov.Enums.Read(enumName);
            if (e == null) return null;

            var result = new EnumInfoModel { Name = e.Name, Label = Safe(() => e.Label), HelpText = Safe(() => e.HelpText) };
            try { result.IsExtensible = e.IsExtensible; } catch { }
            try { var mi = prov.Enums.GetModelInfo(enumName); if (mi?.Count > 0) result.Model = mi.First().Name; } catch { }

            // The stored number is the value whatever UseEnumValue says; a member without a <Value>
            // element is 0, the serializer's omitted default. Settled against two oracles, not
            // against the position in the list: the constants in the shipped assemblies (LeaveTierBasis,
            // UseEnumValue=No: CustomDate=2, AdjustedWorkerStartDate=6) and EnumValueTable in AXDB
            // (10,936 of 11,021 uniquely numbered members of extensible enums).
            try
            {
                foreach (var v in e.EnumValues)
                    result.Values.Add(new EnumValueModel { Name = v.Name, Value = v.Value, Label = Safe(() => v.Label) });
            }
            catch (Exception ex) { Warn("values", enumName, ex); }

            return result;
        }

        // ========================
        // EDT
        // ========================
        public EdtInfoModel? ReadEdt(string edtName)
        {
            var prov = PickProvider(p => p.Edts.Exists(edtName));
            if (prov == null) return null;
            var edt = prov.Edts.Read(edtName);
            if (edt == null) return null;

            // The provider hands the EDT back exactly as its own XML declares it and does NOT
            // fill in what it inherits. When a derived string EDT declares no StringSize of its
            // own, the instance reports the AxEdtString constructor default of 10 instead of
            // the inherited size. Measured against 10.0.2645: ItemFreeTxt read back as 10 and
            // is really 1000 (from ItemFreeTxtBase); ItemId and CustAccount read back as 10 and
            // are really 20.
            //
            // A child CAN declare its own StringSize -- 228 derived EDTs in the shipped corpus
            // do. The platform allows it when the base carries StringSizeIsExtensible = Yes
            // ("StringSize cannot be set on child edt when StringSizeIsExtensible is not set to
            // Yes"). A declared value is left alone here; only the unset case is filled in.
            var declaredLocally = edt is AxEdtString local
                ? SafeInt(() => local.StringSize, UnsetStringSize)
                : 0;

            // ONE walk of the Extends chain, shared by the Root EDT row, the provenance label
            // and the resolver fallback. It costs a full XML deserialize per hop and readEdt is
            // a loop caller -- createD365File issues one per distinct EDT of a new table -- so
            // the walk returns immediately for a root EDT and reads each hop from the child's
            // own provider before paying for a two-provider Exists probe.
            var inherited = FindInheritedStringSize(edt, prov);
            ResolveInheritedEdtProperties(edt, inherited, prov);

            var result = new EdtInfoModel
            {
                Name = edt.Name,
                BaseType = edt.GetType().Name.Replace("AxEdt", ""),
                Extends = Safe(() => edt.Extends),
                // Only when the walk actually reached a root. A chain that broke on a dangling
                // Extends (AmountMST names MoneyMST, which ships no AxEdt file) or on a cycle
                // ends at an ancestor that is NOT the root, and reporting that one as the root
                // would be a wrong answer rather than a missing one.
                RootEdt = inherited.ChainComplete ? inherited.Root : null,
                Label = Safe(() => edt.Label),
                HelpText = Safe(() => edt.HelpText),
            };

            try { var mi = prov.Edts.GetModelInfo(edtName); if (mi?.Count > 0) result.Model = mi.First().Name; } catch { }
            if (edt is AxEdtString s)
            {
                result.StringSize = SafeInt(() => s.StringSize, 0);
                // Provenance only when the reported number is not what this EDT's own XML said.
                // That covers the unset case, and the case where an ancestor's value overrode a
                // declared one (PartyName declares 100, reports DirPartyName's 160).
                //
                // The second half of the test is what keeps the label honest. The NUMBER comes
                // from Microsoft's resolver and the ATTRIBUTION from the walk above -- two
                // different algorithms -- so without agreeing on the value they can disagree on
                // the ancestor, and the report would credit one that declares something else.
                // When they disagree the number still stands; only the claim about where it
                // came from is dropped.
                if (result.StringSize != declaredLocally && inherited.Value == result.StringSize)
                {
                    result.StringSizeInheritedFrom = inherited.DeclaredBy;
                }
            }
            if (edt is AxEdtEnum en) result.EnumType = Safe(() => en.EnumType);
            try { result.ReferenceTable = Safe(() => ((dynamic)edt).ReferenceTable?.Table); } catch { }

            // Gap-fill: additional properties
            try { result.FormHelp = Safe(() => edt.FormHelp); } catch { }
            try { result.ConfigurationKey = Safe(() => ((dynamic)edt).ConfigurationKey); } catch { }
            try { result.Alignment = Safe(() => ((dynamic)edt).Alignment?.ToString()); } catch { }
            // "Not set" for DisplayLength is -1, not 0 (verified against the AxEdtString
            // constructor on 10.0.2645) — so the old `== 0` test never fired and every EDT
            // without a local DisplayLength, 24 446 of the 25 332 indexed, reported -1.
            try { result.DisplayLength = SafeInt(() => ((dynamic)edt).DisplayLength, -1); if (result.DisplayLength < 0) result.DisplayLength = null; } catch { }
            try { result.RelationType = Safe(() => ((dynamic)edt).RelationType?.ToString()); } catch { }

            // AxEdtReal specific
            if (edt is AxEdtReal r2)
            {
                try { result.NoOfDecimals = SafeInt(() => r2.NoOfDecimals, -1); if (result.NoOfDecimals == -1) result.NoOfDecimals = null; } catch { }
                try { result.DecimalSeparator = Safe(() => ((dynamic)r2).DecimalSeparator?.ToString()); } catch { }
                try { result.SignDisplay = Safe(() => ((dynamic)r2).SignDisplay?.ToString()); } catch { }
            }

            return result;
        }

        // ========================
        // FORM
        // ========================
        public FormInfoModel? ReadForm(string formName)
        {
            var prov = PickProvider(p => p.Forms.Exists(formName));
            if (prov == null) return null;
            var form = prov.Forms.Read(formName);
            if (form == null) return null;

            var result = new FormInfoModel { Name = form.Name };
            try { var mi = prov.Forms.GetModelInfo(formName); if (mi?.Count > 0) result.Model = mi.First().Name; } catch { }

            // Form pattern / style
            try { result.FormPattern = Safe(() => ((dynamic)form).Design?.Pattern) ?? Safe(() => ((dynamic)form).Design?.Style?.ToString()); } catch { }

            // Data sources with permissions
            try
            {
                if (form.DataSources != null)
                    foreach (var ds in form.DataSources)
                    {
                        var dsModel = new FormDataSourceModel
                        {
                            Name = ds.Name,
                            Table = Safe(() => ds.Table) ?? "",
                            JoinSource = Safe(() => ds.JoinSource),
                        };
                        try { dsModel.LinkType = Safe(() => ((dynamic)ds).LinkType?.ToString()); } catch { }
                        try { dsModel.AllowEdit = Safe(() => ((dynamic)ds).AllowEdit?.ToString()); } catch { }
                        try { dsModel.AllowCreate = Safe(() => ((dynamic)ds).AllowCreate?.ToString()); } catch { }
                        try { dsModel.AllowDelete = Safe(() => ((dynamic)ds).AllowDelete?.ToString()); } catch { }
                        result.DataSources.Add(dsModel);
                    }
            }
            catch (Exception ex) { Warn("datasources", formName, ex); }

            // Controls with extra properties
            try { if (form.Design?.Controls != null) MapControls(form.Design.Controls, result.Controls, 0); } catch (Exception ex) { Warn("controls", formName, ex); }

            // Methods
            try
            {
                dynamic dForm = form;
                if (dForm.SourceCode?.Methods != null)
                    foreach (dynamic m in dForm.SourceCode.Methods)
                    {
                        var mi = new MethodInfoModel { Name = Safe(() => (string)m.Name) ?? "" };
                        try { mi.Source = Safe(() => (string)m.Source); } catch { }
                        result.Methods.Add(mi);
                    }
            }
            catch (Exception ex) { Warn("methods", formName, ex); }

            return result;
        }

        private void MapControls(dynamic? controls, List<FormControlModel> target, int depth)
        {
            if (controls == null || depth > 15) return;
            try
            {
                foreach (dynamic c in controls!)
                {
                    try
                    {
                        var cm = new FormControlModel { Name = Safe(() => (string)c.Name) ?? "", ControlType = ((object)c).GetType().Name.Replace("AxFormControl", "") };
                        try { cm.DataSource = Safe(() => (string)c.DataSource); cm.DataField = Safe(() => (string)c.DataField); } catch { }
                        // Gap-fill: additional control properties
                        try { cm.Caption = Safe(() => (string)((dynamic)c).Caption); } catch { }
                        try { cm.Label = Safe(() => (string)((dynamic)c).Label); } catch { }
                        try { cm.HelpText = Safe(() => (string)((dynamic)c).HelpText); } catch { }
                        try { cm.Visible = Safe(() => ((dynamic)c).Visible?.ToString()); } catch { }
                        try { cm.Enabled = Safe(() => ((dynamic)c).Enabled?.ToString()); } catch { }
                        try { cm.DataMethod = Safe(() => (string)((dynamic)c).DataMethod); } catch { }
                        try { cm.AutoDeclaration = Safe(() => ((dynamic)c).AutoDeclaration?.ToString()); } catch { }
                        try { if (c.Controls != null) { cm.Children = new List<FormControlModel>(); MapControls(c.Controls, cm.Children, depth + 1); if (cm.Children.Count == 0) cm.Children = null; } } catch { }
                        target.Add(cm);
                    }
                    catch { }
                }
            }
            catch { }
        }

        // ========================
        // QUERY / VIEW / DATA ENTITY / REPORT
        // ========================
        public QueryInfoModel? ReadQuery(string queryName)
        {
            var prov = PickProvider(p => p.Queries.Exists(queryName));
            if (prov == null) return null;
            var q = prov.Queries.Read(queryName);
            if (q == null) return null;
            var result = new QueryInfoModel { Name = q.Name };
            try { var mi = prov.Queries.GetModelInfo(queryName); if (mi?.Count > 0) result.Model = mi.First().Name; } catch { }
            try { result.Description = Safe(() => ((dynamic)q).Description); } catch { }
            try { dynamic dq = q; if (dq.DataSources != null) foreach (dynamic ds in dq.DataSources) result.DataSources.Add(MapQueryDataSource(ds)); } catch (Exception ex) { Warn("dataSources", queryName, ex); }
            return result;
        }

        public ViewInfoModel? ReadView(string viewName)
        {
            var prov = PickProvider(p => p.Views.Exists(viewName));
            if (prov == null) return null;
            var v = prov.Views.Read(viewName);
            if (v == null) return null;
            var result = new ViewInfoModel { Name = v.Name, Label = Safe(() => v.Label), Query = Safe(() => v.Query) };
            try { var mi = prov.Views.GetModelInfo(viewName); if (mi?.Count > 0) result.Model = mi.First().Name; } catch { }

            // Gap-fill: isPublic, isReadOnly, PK
            try { result.IsPublic = IsYes(() => ((dynamic)v).IsPublic); } catch { }
            try { result.IsReadOnly = IsYes(() => ((dynamic)v).IsReadOnly); } catch { }
            try { if (!result.IsReadOnly) result.IsReadOnly = IsYes(() => ((dynamic)v).ViewMetadata.IsReadOnly); } catch { }
            try
            {
                dynamic dv = v;
                if (dv.Indexes != null)
                    foreach (dynamic idx in dv.Indexes)
                    {
                        try
                        {
                            bool isAk = false;
                            try { isAk = idx.AlternateKey?.ToString() == "Yes"; } catch { }
                            if (isAk || result.PrimaryKey == null)
                                result.PrimaryKey = Safe(() => (string)idx.Name);
                        }
                        catch { }
                    }
            }
            catch { }

            // Fields with data source / data field / data method
            try
            {
                if (v.Fields != null)
                    foreach (var f in v.Fields)
                    {
                        var vf = new ViewFieldModel { Name = f.Name, FieldType = f.GetType().Name.Replace("AxViewField", "") };
                        vf.Label = Safe(() => f.Label);
                        if (f is AxViewFieldBound bound)
                        {
                            vf.DataSource = bound.DataSource;
                            vf.DataField = bound.DataField;
                        }
                        else if (f is AxViewFieldComputed computed)
                        {
                            // ViewMethod is a method of the view. Method, in a few views, is one of SysComputedColumn or names its class.
                            vf.DataMethod = !string.IsNullOrEmpty(computed.ViewMethod) ? computed.ViewMethod
                                : string.IsNullOrEmpty(computed.Method) || computed.Method.Contains("::") ? computed.Method
                                : "SysComputedColumn::" + computed.Method;
                            vf.IsComputed = true;
                        }
                        result.Fields.Add(vf);
                    }
            }
            catch (Exception ex) { Warn("fields", viewName, ex); }

            // Relations
            try
            {
                dynamic dv2 = v;
                if (dv2.Relations != null)
                    foreach (dynamic rel in dv2.Relations)
                    {
                        var ri = new RelationInfoModel
                        {
                            Name = Safe(() => (string)rel.Name) ?? "",
                            RelatedTable = Safe(() => (string)rel.RelatedTable) ?? "",
                        };
                        try { ri.Cardinality = Safe(() => rel.Cardinality?.ToString()); } catch { }
                        try { ri.RelatedTableCardinality = Safe(() => rel.RelatedTableCardinality?.ToString()); } catch { }
                        try
                        {
                            if (rel.Constraints != null)
                                foreach (dynamic c in rel.Constraints)
                                {
                                    ri.Constraints.Add(new RelationConstraintModel
                                    {
                                        Field = Safe(() => (string)c.Field),
                                        RelatedField = Safe(() => (string)c.RelatedField),
                                    });
                                }
                        }
                        catch { }
                        result.Relations.Add(ri);
                    }
            }
            catch { }

            // Methods
            try
            {
                dynamic dv3 = v;
                if (dv3.SourceCode?.Methods != null)
                    foreach (dynamic m in dv3.SourceCode.Methods)
                    {
                        var mi2 = new MethodInfoModel { Name = Safe(() => (string)m.Name) ?? "" };
                        try { mi2.Source = Safe(() => (string)m.Source); } catch { }
                        result.Methods.Add(mi2);
                    }
            }
            catch { }

            // DataSources (from the view's query)
            try
            {
                dynamic dv4 = v;
                AddQueryDataSources(dv4.ViewMetadata?.DataSources, null, result.DataSources);
            }
            catch { }

            return result;
        }

        public DataEntityInfoModel? ReadDataEntity(string entityName)
        {
            var prov = PickProvider(p => p.DataEntityViews.Exists(entityName));
            if (prov == null) return null;
            var e = prov.DataEntityViews.Read(entityName);
            if (e == null) return null;
            var result = new DataEntityInfoModel { Name = e.Name, Label = Safe(() => e.Label), PublicEntityName = Safe(() => e.PublicEntityName), PublicCollectionName = Safe(() => e.PublicCollectionName), IsPublic = IsYes(() => e.IsPublic) };
            try { var mi = prov.DataEntityViews.GetModelInfo(entityName); if (mi?.Count > 0) result.Model = mi.First().Name; } catch { }

            // Gap-fill: isReadOnly, entityCategory, DMF, stagingTable
            try { result.IsReadOnly = IsYes(() => ((dynamic)e).IsReadOnly); } catch { }
            try { result.EntityCategory = Safe(() => ((dynamic)e).EntityCategory?.ToString()); } catch { }
            try { result.DataManagementEnabled = IsYes(() => ((dynamic)e).DataManagementEnabled); } catch { }
            try { result.StagingTable = Safe(() => ((dynamic)e).DataManagementStagingTable); } catch { }

            // Fields with extended info
            try
            {
                if (e.Fields != null)
                    foreach (var f in e.Fields)
                    {
                        var fi = new FieldInfoModel { Name = f.Name, FieldType = f.GetType().Name.Replace("AxDataEntityViewField", "").Replace("AxViewField", "") };
                        fi.Label = Safe(() => f.Label);
                        result.Fields.Add(fi);

                        if (f is AxDataEntityViewMappedField mapped && !(string.IsNullOrEmpty(mapped.DataSource) && string.IsNullOrEmpty(mapped.DataField)))
                            result.FieldMappings.Add(new DataEntityFieldMappingModel { FieldName = f.Name, DataSource = mapped.DataSource, DataField = mapped.DataField });
                        else if (f is AxDataEntityViewUnmappedField unmapped)
                            result.UnmappedFields.Add(new DataEntityUnmappedFieldModel
                            {
                                FieldName = f.Name,
                                ComputedFieldMethod = unmapped.ComputedFieldMethod,
                                IsVirtual = !IsYes(() => unmapped.IsComputedField),
                            });
                    }
            }
            catch (Exception ex) { Warn("fields", entityName, ex); }

            // Data sources
            // AxDataEntityView keeps its data sources on ViewMetadata (an AxQuerySimple),
            // not on the entity itself, the same as AxView. Child data sources nest under
            // each data source's own DataSources collection.
            try { dynamic de = e; AddQueryDataSources(de.ViewMetadata?.DataSources, null, result.DataSources); } catch (Exception ex) { Warn("dataSources", entityName, ex); }

            // An entity has Keys, not Indexes like a table or a view.
            try
            {
                foreach (var key in e.Keys)
                    result.Keys.Add(new DataEntityKeyModel { Name = key.Name, Fields = key.Fields.Select(f => f.DataField).ToList() });
                // Last: after a failed read of the keys, no reply may say that the primary key names none.
                result.PrimaryKey = Safe(() => e.PrimaryKey);
            }
            catch (Exception ex) { Warn("keys", entityName, ex); }

            return result;
        }

        public ReportInfoModel? ReadReport(string reportName)
        {
            try
            {
                var prov = PickProvider(p => p.Reports.Exists(reportName));
                if (prov == null) return null;
                var r = prov.Reports.Read(reportName);
                if (r == null) return null;
                var result = new ReportInfoModel { Name = r.Name };
                try { var mi = prov.Reports.GetModelInfo(reportName); if (mi?.Count > 0) result.Model = mi.First().Name; } catch { }

                // DataSets with fields and type info
                try
                {
                    if (r.DataSets != null)
                        foreach (dynamic ds in r.DataSets)
                        {
                            var dsModel = new ReportDataSetModel { Name = Safe(() => (string)ds.Name) ?? "Unknown" };
                            try { dsModel.DataSourceType = Safe(() => ds.DataSourceType?.ToString()); } catch { }
                            try { dsModel.Query = Safe(() => (string)ds.Query); } catch { }
                            try
                            {
                                if (ds.Fields != null)
                                    foreach (dynamic f in ds.Fields)
                                    {
                                        dsModel.Fields.Add(new ReportDataSetFieldModel
                                        {
                                            Name = Safe(() => (string)f.Name) ?? "",
                                            DataField = Safe(() => (string)f.DataField),
                                            DataType = Safe(() => f.DataType?.ToString()),
                                        });
                                    }
                            }
                            catch { }
                            result.DataSets.Add(dsModel);
                        }
                }
                catch { }

                // Designs
                try
                {
                    dynamic dr = r;
                    if (dr.Designs != null)
                        foreach (dynamic d in dr.Designs)
                        {
                            var dm = new ReportDesignModel { Name = Safe(() => (string)d.Name) ?? "" };
                            try { dm.Caption = Safe(() => (string)d.Caption); } catch { }
                            try { dm.Style = Safe(() => (string)d.Style); } catch { }
                            try { dm.HasRdl = !string.IsNullOrEmpty(Safe(() => (string)d.Text)); } catch { }
                            result.Designs.Add(dm);
                        }
                }
                catch { }

                return result;
            }
            catch { return null; }
        }

        private QueryDataSourceModel MapQueryDataSource(dynamic ds)
        {
            var model = new QueryDataSourceModel { Name = Safe(() => (string)ds.Name) ?? "", Table = Safe(() => (string)ds.Table) ?? "" };
            try { model.JoinMode = Safe(() => ds.JoinMode?.ToString()); } catch { }
            try { model.FetchMode = Safe(() => ds.FetchMode?.ToString()); } catch { }

            model.Ranges = ReadRanges(ds, model.Name);

            // Fields
            try
            {
                if (ds.Fields?.Dynamic?.ToString() != "Yes" && ds.Fields != null)
                {
                    model.Fields = new List<string>();
                    foreach (dynamic f in ds.Fields)
                    {
                        string? fn = Safe(() => (string)f.Field);
                        if (!string.IsNullOrEmpty(fn)) model.Fields.Add(fn!);
                    }
                    if (model.Fields.Count == 0) model.Fields = null;
                }
            }
            catch { }

            // Child data sources
            try
            {
                if (ds.DataSources != null)
                {
                    model.ChildDataSources = new List<QueryDataSourceModel>();
                    foreach (dynamic child in ds.DataSources) model.ChildDataSources.Add(MapQueryDataSource(child));
                    if (model.ChildDataSources.Count == 0) model.ChildDataSources = null;
                }
            }
            catch { }
            return model;
        }

        // ========================
        // CAPABILITIES
        // ========================

        /// <summary>
        /// Returns a capabilities map listing available modification operations per object type.
        /// This is a static declaration — no reflection needed.
        /// </summary>
        public CapabilitiesModel GetCapabilities()
        {
            return new CapabilitiesModel
            {
                ObjectTypes = new Dictionary<string, List<string>>
                {
                    ["table"] = new List<string> { "add-field", "modify-field", "rename-field", "replace-all-fields", "remove-field", "add-index", "remove-index", "add-relation", "remove-relation", "add-field-group", "remove-field-group", "add-field-to-field-group", "add-method", "remove-method", "replace-code", "modify-property" },
                    ["table-extension"] = new List<string> { "add-field", "modify-field", "rename-field", "remove-field", "add-index", "remove-index", "add-relation", "remove-relation", "add-field-group", "remove-field-group", "add-field-to-field-group", "add-field-modification", "add-method", "remove-method", "replace-code", "modify-property" },
                    ["class"] = new List<string> { "add-method", "remove-method", "replace-code", "modify-property" },
                    ["class-extension"] = new List<string> { "add-method", "remove-method", "replace-code", "modify-property" },
                    ["form"] = new List<string> { "add-method", "remove-method", "replace-code", "modify-property" },
                    ["form-extension"] = new List<string> { "add-control", "add-data-source", "add-method", "remove-method", "replace-code", "modify-property" },
                    ["enum"] = new List<string> { "modify-property" },
                    ["edt"] = new List<string> { "modify-property" },
                    ["view"] = new List<string> { "add-method", "remove-method", "replace-code", "modify-property" },
                    ["query"] = new List<string> { "modify-property" },
                    ["report"] = new List<string> { "modify-property" },
                }
            };
        }

        // ========================
        // FORM PATTERN DISCOVERY
        // ========================

        /// <summary>
        /// Discovers available D365FO form patterns by attempting to load
        /// Microsoft.Dynamics.AX.Metadata.Patterns.dll from the D365FO bin directory.
        /// Falls back to a hardcoded list of well-known patterns.
        /// </summary>
        public FormPatternDiscoveryResult DiscoverFormPatterns()
        {
            var result = new FormPatternDiscoveryResult();

            // Attempt runtime discovery from PatternFactory
            try
            {
                var binPath = System.IO.Path.Combine(_packagesPath, "bin");
                var patternsDll = System.IO.Path.Combine(binPath, "Microsoft.Dynamics.AX.Metadata.Patterns.dll");

                if (System.IO.File.Exists(patternsDll))
                {
                    var assembly = System.Reflection.Assembly.LoadFrom(patternsDll);
                    var factoryType = assembly.GetType("Microsoft.Dynamics.AX.Metadata.Patterns.PatternFactory");

                    if (factoryType != null)
                    {
                        var getAllMethod = factoryType.GetMethod("GetAllPatterns", System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Static);
                        if (getAllMethod != null)
                        {
                            var patterns = getAllMethod.Invoke(null, null) as System.Collections.IEnumerable;
                            if (patterns != null)
                            {
                                foreach (dynamic p in patterns)
                                {
                                    try
                                    {
                                        result.Patterns.Add(new FormPatternModel
                                        {
                                            Name = Safe(() => (string)p.Name) ?? "",
                                            Version = Safe(() => p.Version?.ToString() as string),
                                            Description = Safe(() => (string)p.Description),
                                        });
                                    }
                                    catch { }
                                }
                                result.Count = result.Patterns.Count;
                                result.Source = "runtime";
                                Console.Error.WriteLine($"[INFO] Discovered {result.Count} form patterns from Patterns DLL");
                                return result;
                            }
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"[WARN] Pattern discovery via DLL failed: {ex.Message}");
            }

            // Fallback: well-known patterns
            var knownPatterns = new[] {
                ("SimpleList", "Simple flat list of records"),
                ("SimpleListDetails", "List with details pane"),
                ("DetailsMaster", "Master record form with header and lines"),
                ("DetailsTransaction", "Transaction form with header and lines"),
                ("Dialog", "Modal dialog box"),
                ("DropDialog", "Drop dialog (compact dialog)"),
                ("TableOfContents", "Navigation form with sections"),
                ("ListPage", "Browse/filter list page"),
                ("Lookup", "Lookup form for field selection"),
                ("FactBox", "FactBox information panel"),
                ("FormPart", "Embedded form part"),
                ("Workspace", "Operational workspace with panorama sections"),
                ("WizardDialog", "Multi-step wizard dialog"),
            };

            foreach (var (name, desc) in knownPatterns)
                result.Patterns.Add(new FormPatternModel { Name = name, Description = desc });

            result.Count = result.Patterns.Count;
            result.Source = "hardcoded";
            return result;
        }

        // ========================
        // SEARCH / LIST
        // ========================
        public SearchResultModel SearchObjects(string type, string query, int maxResults)
        {
            var result = new SearchResultModel();
            // seen set prevents duplicate names when the same object exists in both providers
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            // Takes the getter, not a materialized list: as an ARGUMENT, Keys(...) ran to
            // completion before this method could return, so every collection was fully
            // enumerated even when the result budget was already full. For the default
            // "all" filter that is 14 primary-key lists per search, on both providers.
            void Search(string objType, Func<IEnumerable<string>> getter)
            {
                // Budget spent — do not touch this collection at all.
                if (result.Results.Count >= maxResults) return;
                try
                {
                    var raw = getter();
                    if (raw == null) return;
                    foreach (var n in raw)
                    {
                        // Stops ENUMERATING, not merely adding.
                        if (result.Results.Count >= maxResults) return;
                        if (n.IndexOf(query, StringComparison.OrdinalIgnoreCase) >= 0 && seen.Add(n))
                            result.Results.Add(new SearchItemModel { Name = n, Type = objType });
                    }
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"[WARN] Search: could not list '{objType}': {ex.GetType().Name}: {ex.Message}");
                }
            }

            // Collections are accessed STRONGLY-TYPED through the public
            // Microsoft.Dynamics.AX.Metadata.Providers.IMetadataProvider interface — NOT via
            // `dynamic`. The concrete provider (DiskMetadataProvider) is an internal type, and
            // the DLR cannot bind to public members of an internal type from this assembly:
            // `dynamic dyn = prov; dyn.MenuItemDisplays` throws RuntimeBinderException
            // ("'object' does not contain a definition for 'MenuItemDisplays'") and silently
            // yields nothing — which is exactly how menu items/security stayed invisible.
            // Interface access binds at compile time and works.
            void SearchProvider(IMetadataProvider prov)
            {
                try
                {
                    switch (type.ToLowerInvariant())
                    {
                        case "table": Search("table", () => prov.Tables.GetPrimaryKeys()); break;
                        case "class": Search("class", () => prov.Classes.GetPrimaryKeys()); break;
                        case "enum": Search("enum", () => prov.Enums.GetPrimaryKeys()); break;
                        case "edt": Search("edt", () => prov.Edts.GetPrimaryKeys()); break;
                        case "form": Search("form", () => prov.Forms.GetPrimaryKeys()); break;
                        case "query": Search("query", () => prov.Queries.GetPrimaryKeys()); break;
                        case "view": Search("view", () => prov.Views.GetPrimaryKeys()); break;
                        case "data-entity":
                        case "dataentity": Search("data-entity", () => prov.DataEntityViews.GetPrimaryKeys()); break;

                        case "menu-item-display": Search("menu-item-display", () => prov.MenuItemDisplays.GetPrimaryKeys()); break;
                        case "menu-item-action": Search("menu-item-action", () => prov.MenuItemActions.GetPrimaryKeys()); break;
                        case "menu-item-output": Search("menu-item-output", () => prov.MenuItemOutputs.GetPrimaryKeys()); break;

                        case "security-privilege": Search("security-privilege", () => prov.SecurityPrivileges.GetPrimaryKeys()); break;
                        case "security-duty": Search("security-duty", () => prov.SecurityDuties.GetPrimaryKeys()); break;
                        case "security-role": Search("security-role", () => prov.SecurityRoles.GetPrimaryKeys()); break;

                        case "table-extension": Search("table-extension", () => prov.TableExtensions.GetPrimaryKeys()); break;
                        // IMetadataProvider has no ClassExtensions collection — CoC/augmentation
                        // classes live in the regular Classes collection (named *_Extension). The
                        // bridge can't filter them out here, so return nothing and let the caller
                        // fall back to the SQLite index, which indexes class-extension explicitly.
                        case "class-extension":
                            Console.Error.WriteLine("[DEBUG] Search: class-extension requested — no IMetadataProvider collection; falling back to SQLite index");
                            break;
                        case "form-extension": Search("form-extension", () => prov.FormExtensions.GetPrimaryKeys()); break;
                        case "enum-extension": Search("enum-extension", () => prov.EnumExtensions.GetPrimaryKeys()); break;
                        case "edt-extension": Search("edt-extension", () => prov.EdtExtensions.GetPrimaryKeys()); break;
                        case "data-entity-extension": Search("data-entity-extension", () => prov.DataEntityViewExtensions.GetPrimaryKeys()); break;

                        default:
                            // "all" (or any unrecognized filter): enumerate every object kind so
                            // nothing — menu items included — is silently invisible to search.
                            Search("table", () => prov.Tables.GetPrimaryKeys());
                            Search("class", () => prov.Classes.GetPrimaryKeys());
                            Search("enum", () => prov.Enums.GetPrimaryKeys());
                            Search("edt", () => prov.Edts.GetPrimaryKeys());
                            Search("form", () => prov.Forms.GetPrimaryKeys());
                            Search("query", () => prov.Queries.GetPrimaryKeys());
                            Search("view", () => prov.Views.GetPrimaryKeys());
                            Search("data-entity", () => prov.DataEntityViews.GetPrimaryKeys());
                            Search("menu-item-display", () => prov.MenuItemDisplays.GetPrimaryKeys());
                            Search("menu-item-action", () => prov.MenuItemActions.GetPrimaryKeys());
                            Search("menu-item-output", () => prov.MenuItemOutputs.GetPrimaryKeys());
                            Search("security-privilege", () => prov.SecurityPrivileges.GetPrimaryKeys());
                            Search("security-duty", () => prov.SecurityDuties.GetPrimaryKeys());
                            Search("security-role", () => prov.SecurityRoles.GetPrimaryKeys());
                            break;
                    }
                }
                catch (Exception ex) { Console.Error.WriteLine($"[WARN] Search error: {ex.Message}"); }
            }

            // Search primary provider first, then reference provider (UDE fallback)
            SearchProvider(_provider);
            if (_referenceProvider != null && result.Results.Count < maxResults)
                SearchProvider(_referenceProvider);

            result.TotalCount = result.Results.Count;
            return result;
        }

        // ========================
        // SECURITY ARTIFACTS (Phase 6 — bridge read)
        // ========================

        /// <summary>
        /// Read a security privilege via IMetadataProvider, including entry points and parent duties.
        /// </summary>
        public object? ReadSecurityPrivilege(string name)
        {
            try
            {
                // Access collections via IMetadataProvider interface (compile-time binding).
                // Avoids RuntimeBinderException when DiskMetadataProvider (internal type)
                // is accessed through dynamic from another assembly.
                var privileges = _provider.SecurityPrivileges;
                dynamic? axObj = privileges.Read(name);
                // Fallback to reference provider (UDE: Microsoft packages)
                if (axObj == null && _referenceProvider != null)
                {
                    privileges = _referenceProvider!.SecurityPrivileges;
                    axObj = privileges.Read(name);
                }
                if (axObj == null) return null;

                string? model = null;
                try { var mi = privileges.GetModelInfo(name); if (mi?.Count > 0) model = mi.First().Name; } catch { }

                var entryPoints = new List<object>();
                try
                {
                    foreach (var ep in axObj.EntryPoints)
                    {
                        entryPoints.Add(new
                        {
                            objectType = Safe(() => (string)ep.ObjectType.ToString()),
                            objectName = Safe(() => (string)ep.ObjectName),
                            accessLevel = Safe(() => (string)ep.Grant.ToString()),
                        });
                    }
                }
                catch { }

                // Find parent duties that contain this privilege.
                //
                // `parentDutiesComplete` is the honest part: this is a scan over
                // every duty, and a failure anywhere in it used to return an
                // EMPTY list that reads as "this privilege is in no duty" — the
                // exact claim BPErrorPrivilegeNotCoveredByDuty is about, and the
                // one an agent acts on by adding it to a duty it may already be
                // in. A per-duty read that fails only makes THAT duty unknown;
                // a failure of the enumeration makes the whole answer unusable.
                var parentDuties = new List<object>();
                var parentDutiesComplete = true;
                try
                {
                    foreach (var dutyName in _provider.SecurityDuties.GetPrimaryKeys())
                    {
                        try
                        {
                            dynamic duty = _provider.SecurityDuties.Read(dutyName);
                            if (duty?.Privileges == null) continue;
                            foreach (var p in duty.Privileges)
                            {
                                if ((string)p.Name == name)
                                {
                                    parentDuties.Add(new { name = dutyName });
                                    break;
                                }
                            }
                        }
                        catch { parentDutiesComplete = false; }
                    }
                }
                catch (Exception ex)
                {
                    parentDutiesComplete = false;
                    Console.Error.WriteLine($"[WARN] parent-duty scan for privilege '{name}' failed: {ex.Message}");
                }

                return new
                {
                    artifactType = "privilege",
                    name = (string)axObj.Name,
                    label = Safe(() => (string)axObj.Label),
                    description = Safe(() => (string)axObj.Description),
                    model,
                    entryPoints,
                    parentDuties,
                    parentDutiesComplete,
                    _source = "C# bridge (IMetadataProvider)"
                };
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"[WARN] ReadSecurityPrivilege({name}): {ex.Message}");
                return null;
            }
        }

        /// <summary>
        /// Read a security duty via IMetadataProvider, including child privileges and parent roles.
        /// </summary>
        public object? ReadSecurityDuty(string name)
        {
            try
            {
                // Access collections via IMetadataProvider interface (compile-time binding).
                // Avoids RuntimeBinderException when DiskMetadataProvider (internal type)
                // is accessed through dynamic from another assembly.
                var duties = _provider.SecurityDuties;
                dynamic? axObj = duties.Read(name);
                // Fallback to reference provider (UDE: Microsoft packages)
                if (axObj == null && _referenceProvider != null)
                {
                    duties = _referenceProvider!.SecurityDuties;
                    axObj = duties.Read(name);
                }
                if (axObj == null) return null;

                string? model = null;
                try { var mi = duties.GetModelInfo(name); if (mi?.Count > 0) model = mi.First().Name; } catch { }

                var childPrivileges = new List<object>();
                try
                {
                    foreach (var p in axObj.Privileges)
                    {
                        childPrivileges.Add(new { name = Safe(() => (string)p.Name) });
                    }
                }
                catch { }

                var subDuties = new List<object>();
                try
                {
                    foreach (var d in axObj.SubDuties)
                    {
                        subDuties.Add(new { name = Safe(() => (string)d.Name) });
                    }
                }
                catch { }

                // Find parent roles that contain this duty
                var parentRoles = new List<object>();
                try
                {
                    foreach (var roleName in _provider.SecurityRoles.GetPrimaryKeys())
                    {
                        try
                        {
                            dynamic role = _provider.SecurityRoles.Read(roleName);
                            if (role?.Duties == null) continue;
                            foreach (var d in role.Duties)
                            {
                                if ((string)d.Name == name)
                                {
                                    parentRoles.Add(new { name = roleName });
                                    break;
                                }
                            }
                        }
                        catch { }
                    }
                }
                catch { }

                return new
                {
                    artifactType = "duty",
                    name = (string)axObj.Name,
                    label = Safe(() => (string)axObj.Label),
                    description = Safe(() => (string)axObj.Description),
                    model,
                    childPrivileges,
                    subDuties,
                    parentRoles,
                    _source = "C# bridge (IMetadataProvider)"
                };
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"[WARN] ReadSecurityDuty({name}): {ex.Message}");
                return null;
            }
        }

        /// <summary>
        /// Read a security role via IMetadataProvider, including child duties and privileges.
        /// </summary>
        public object? ReadSecurityRole(string name)
        {
            try
            {
                // Access collections via IMetadataProvider interface (compile-time binding).
                // Avoids RuntimeBinderException when DiskMetadataProvider (internal type)
                // is accessed through dynamic from another assembly.
                var roles = _provider.SecurityRoles;
                dynamic? axObj = roles.Read(name);
                // Fallback to reference provider (UDE: Microsoft packages)
                if (axObj == null && _referenceProvider != null)
                {
                    roles = _referenceProvider!.SecurityRoles;
                    axObj = roles.Read(name);
                }
                if (axObj == null) return null;

                string? model = null;
                try { var mi = roles.GetModelInfo(name); if (mi?.Count > 0) model = mi.First().Name; } catch { }

                var childDuties = new List<object>();
                try
                {
                    foreach (var d in axObj.Duties)
                    {
                        childDuties.Add(new { name = Safe(() => (string)d.Name) });
                    }
                }
                catch { }

                var childPrivileges = new List<object>();
                try
                {
                    foreach (var p in axObj.Privileges)
                    {
                        childPrivileges.Add(new { name = Safe(() => (string)p.Name) });
                    }
                }
                catch { }

                var subRoles = new List<object>();
                try
                {
                    foreach (var sr in axObj.SubRoles)
                    {
                        subRoles.Add(new { name = Safe(() => (string)sr.Name) });
                    }
                }
                catch { }

                return new
                {
                    artifactType = "role",
                    name = (string)axObj.Name,
                    label = Safe(() => (string)axObj.Label),
                    description = Safe(() => (string)axObj.Description),
                    model,
                    childDuties,
                    childPrivileges,
                    subRoles,
                    _source = "C# bridge (IMetadataProvider)"
                };
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"[WARN] ReadSecurityRole({name}): {ex.Message}");
                return null;
            }
        }

        // ========================
        // MENU ITEM (Phase 6 — bridge read)
        // ========================

        /// <summary>
        /// Read a menu item (display/action/output) via IMetadataProvider.
        /// Tries all 3 types if itemType is "any".
        /// </summary>
        public object? ReadMenuItem(string name, string itemType = "any")
        {
            try
            {
                var tryTypes = itemType.ToLowerInvariant() switch
                {
                    "display" => new[] { "display" },
                    "action" => new[] { "action" },
                    "output" => new[] { "output" },
                    _ => new[] { "display", "action", "output" }
                };

                // Try primary provider first, then reference provider (UDE fallback)
                foreach (var prov in new[] { _provider, _referenceProvider }.Where(p => p != null))
                {
                    foreach (var tryType in tryTypes)
                    {
                        try
                        {
                            // Access collections via IMetadataProvider interface (compile-time binding).
                            // Avoids RuntimeBinderException when DiskMetadataProvider (internal type)
                            // is accessed through dynamic from another assembly.
                            dynamic? axObj = tryType switch
                            {
                                "display" => (object?)prov!.MenuItemDisplays.Read(name),
                                "action"  => (object?)prov!.MenuItemActions.Read(name),
                                "output"  => (object?)prov!.MenuItemOutputs.Read(name),
                                _ => throw new InvalidOperationException()
                            };
                            if (axObj == null) continue;

                            string? model = null;
                            try
                            {
                                var rawMi = tryType switch
                                {
                                    "display" => (object?)prov!.MenuItemDisplays.GetModelInfo(name),
                                    "action"  => (object?)prov!.MenuItemActions.GetModelInfo(name),
                                    _         => (object?)prov!.MenuItemOutputs.GetModelInfo(name),
                                };
                                if (rawMi != null) { dynamic dmi = rawMi; if (dmi.Count > 0) model = (string?)dmi.First().Name; }
                            }
                            catch { }

                            return new
                            {
                                name = (string)axObj.Name,
                                menuItemType = tryType,
                                label = Safe(() => (string)axObj.Label),
                                helpText = Safe(() => (string)axObj.HelpText),
                                objectType = Safe(() => (string)axObj.ObjectType.ToString()),
                                @object = Safe(() => (string)axObj.Object),
                                openMode = Safe(() => (string)axObj.OpenMode.ToString()),
                                linkedPermissionType = Safe(() => (string)axObj.LinkedPermissionType.ToString()),
                                linkedPermissionObject = Safe(() => (string)axObj.LinkedPermissionObject),
                                model,
                                _source = "C# bridge (IMetadataProvider)"
                            };
                        }
                        catch { }
                    }
                    // not found in this provider — try the next one
                }
                return null;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"[WARN] ReadMenuItem({name}, {itemType}): {ex.Message}");
                return null;
            }
        }

        // ========================
        // TABLE EXTENSIONS (Phase 6 — bridge read)
        // ========================

        /// <summary>
        /// List all table extensions for a given base table by enumerating TableExtensions
        /// whose name starts with "{baseTable}." (D365FO naming convention).
        /// </summary>
        public object? ReadTableExtensions(string baseTableName)
        {
            try
            {
                var prefix = $"{baseTableName}.";
                var extensions = new List<object>();
                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

                void CollectExtensions(IMetadataProvider prov)
                {
                    try
                    {
                        var allExtKeys = prov.TableExtensions.GetPrimaryKeys();
                        foreach (var extName in allExtKeys)
                        {
                            if (!extName.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) continue;
                            if (!seen.Add(extName)) continue; // already collected from primary

                            try
                            {
                                var ext = prov.TableExtensions.Read(extName);
                                if (ext == null) continue;

                                string? model = null;
                                try { var mi = prov.TableExtensions.GetModelInfo(extName); if (mi?.Count > 0) model = mi.First().Name; } catch { }

                                var addedFields = new List<string>();
                                try { foreach (var f in ext.Fields) addedFields.Add(f.Name); } catch { }

                                var addedIndexes = new List<string>();
                                try { foreach (var i in ext.Indexes) addedIndexes.Add(i.Name); } catch { }

                                var addedFieldGroups = new List<string>();
                                try { foreach (var g in ext.FieldGroups) addedFieldGroups.Add(g.Name); } catch { }

                                var addedRelations = new List<string>();
                                try { foreach (var r in ext.Relations) addedRelations.Add(r.Name); } catch { }

                                extensions.Add(new
                                {
                                    extensionName = extName,
                                    model,
                                    addedFields,
                                    addedIndexes,
                                    addedFieldGroups,
                                    addedRelations,
                                });
                            }
                            catch { }
                        }
                    }
                    catch { }
                }

                // Collect from primary provider first, then reference provider (UDE fallback)
                CollectExtensions(_provider);
                if (_referenceProvider != null) CollectExtensions(_referenceProvider);

                return new
                {
                    baseTable = baseTableName,
                    extensionCount = extensions.Count,
                    extensions,
                    _source = "C# bridge (IMetadataProvider)"
                };
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"[WARN] ReadTableExtensions({baseTableName}): {ex.Message}");
                return null;
            }
        }

        // ========================
        // CODE COMPLETION (Phase 6 — bridge read)
        // ========================

        /// <summary>
        /// Returns method/field members for a class or table, suitable for code completion.
        /// For classes: methods from SourceCode/Methods.
        /// For tables: fields + methods.
        /// </summary>
        public object? GetCompletionMembers(string symbolName)
        {
            try
            {
                // Try as class first (primary then reference provider)
                var classProv = PickProvider(p => p.Classes.Exists(symbolName));
                if (classProv != null)
                {
                    var cls = classProv.Classes.Read(symbolName);
                    if (cls == null) return null;

                    var methods = new List<object>();
                    try
                    {
                        foreach (var m in cls.Methods)
                        {
                            // Extract first line of Source as signature
                            string? sig = null;
                            try
                            {
                                var src = m.Source;
                                if (!string.IsNullOrEmpty(src))
                                {
                                    // Find the first non-comment, non-attribute, non-blank line
                                    foreach (var line in src.Split('\n'))
                                    {
                                        var trimmed = line.Trim();
                                        if (string.IsNullOrEmpty(trimmed) || trimmed.StartsWith("//") ||
                                            trimmed.StartsWith("/*") || trimmed.StartsWith("*") ||
                                            trimmed.StartsWith("[") || trimmed == "{") continue;
                                        sig = trimmed.TrimEnd('{').Trim();
                                        break;
                                    }
                                }
                            }
                            catch { }
                            methods.Add(new { name = m.Name, signature = sig, kind = "method" });
                        }
                    }
                    catch { }

                    string? model = null;
                    try { var mi = classProv.Classes.GetModelInfo(symbolName); if (mi?.Count > 0) model = mi.First().Name; } catch { }

                    return new
                    {
                        symbolName,
                        symbolType = "class",
                        model,
                        members = methods,
                        _source = "C# bridge (IMetadataProvider)"
                    };
                }

                // Try as table (primary then reference provider)
                var tableProv2 = PickProvider(p => p.Tables.Exists(symbolName));
                if (tableProv2 != null)
                {
                    var tbl = tableProv2.Tables.Read(symbolName);
                    if (tbl == null) return null;

                    var members = new List<object>();
                    try { foreach (var f in tbl.Fields) members.Add(new { name = f.Name, signature = $"{f.Name} : {f.GetType().Name.Replace("AxTableField", "")}", kind = "field" }); } catch { }
                    try { foreach (var m in tbl.Methods) members.Add(new { name = m.Name, signature = (string?)null, kind = "method" }); } catch { }

                    string? model = null;
                    try { var mi = tableProv2.Tables.GetModelInfo(symbolName); if (mi?.Count > 0) model = mi.First().Name; } catch { }

                    return new
                    {
                        symbolName,
                        symbolType = "table",
                        model,
                        members,
                        _source = "C# bridge (IMetadataProvider)"
                    };
                }

                return null;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"[WARN] GetCompletionMembers({symbolName}): {ex.Message}");
                return null;
            }
        }

        public object ListObjects(string type)
        {
            IList<string> GetKeys(IMetadataProvider prov) => type.ToLowerInvariant() switch
            {
                "table" => prov.Tables.GetPrimaryKeys(),
                "class" => prov.Classes.GetPrimaryKeys(),
                "enum" => prov.Enums.GetPrimaryKeys(),
                "edt" => prov.Edts.GetPrimaryKeys(),
                "form" => prov.Forms.GetPrimaryKeys(),
                "view" => prov.Views.GetPrimaryKeys(),
                "query" => prov.Queries.GetPrimaryKeys(),
                "dataentity" => prov.DataEntityViews.GetPrimaryKeys(),
                _ => new List<string>()
            };

            // Merge keys from both providers (deduplicated)
            var allKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            try { foreach (var k in GetKeys(_provider)) allKeys.Add(k); } catch { }
            if (_referenceProvider != null)
            {
                try { foreach (var k in GetKeys(_referenceProvider)) allKeys.Add(k); } catch { }
            }
            var keys = allKeys.OrderBy(k => k).ToList();
            return new { type, count = keys.Count, names = keys };
        }

        // ========================
        // HELPERS
        // ========================
        private static string? Safe(Func<string?> f) { try { return f(); } catch { return null; } }
        private static bool IsYes(Func<object> f) { try { return f()?.ToString() == "Yes"; } catch { return false; } }
        private static int SafeInt(Func<int> f, int d) { try { return f(); } catch { return d; } }
        /// <summary>
        /// Flattens an AxQuerySimple data source tree (views and data entities) depth first.
        /// Each embedded data source records its parent as JoinSource and its JoinMode as
        /// LinkType. The root has neither.
        /// </summary>
        private static void AddQueryDataSources(dynamic? dataSources, string? parent, List<FormDataSourceModel> into)
        {
            if (dataSources == null) return;
            foreach (dynamic ds in dataSources)
            {
                string name = Safe(() => (string)ds.Name) ?? "";
                into.Add(new FormDataSourceModel
                {
                    Name = name,
                    Table = Safe(() => (string)ds.Table) ?? "",
                    JoinSource = parent,
                    LinkType = parent == null ? null : Safe(() => (string)ds.JoinMode.ToString()),
                    Ranges = ReadRanges(ds, name),
                    Relations = parent == null ? null : ReadJoinRelations(ds, name),
                    UseRelations = parent != null && IsYes(() => ds.UseRelations) ? true : (bool?)null,
                });
                dynamic? children = null;
                try { children = ds.DataSources; } catch { }
                AddQueryDataSources(children, name, into);
            }
        }

        /// <summary>The ranges of one query data source, null when it has none.</summary>
        private static List<QueryRangeModel>? ReadRanges(dynamic ds, string dataSourceName)
        {
            var ranges = new List<QueryRangeModel>();
            try
            {
                if (ds.Ranges != null)
                    foreach (dynamic range in ds.Ranges)
                        ranges.Add(new QueryRangeModel
                        {
                            Field = Safe(() => (string)range.Field) ?? "",
                            Value = Safe(() => (string)range.Value),
                            Status = Safe(() => range.Status?.ToString()),
                        });
            }
            catch (Exception ex) { Warn("ranges", dataSourceName, ex); }
            return ranges.Count > 0 ? ranges : null;
        }

        /// <summary>The join conditions of one query data source, null when it has none.</summary>
        private static List<QueryJoinRelationModel>? ReadJoinRelations(dynamic ds, string dataSourceName)
        {
            var relations = new List<QueryJoinRelationModel>();
            try
            {
                if (ds.Relations != null)
                    foreach (dynamic relation in ds.Relations)
                        relations.Add(new QueryJoinRelationModel
                        {
                            JoinDataSource = Safe(() => (string)relation.JoinDataSource),
                            Field = Safe(() => (string)relation.Field),
                            RelatedField = Safe(() => (string)relation.RelatedField),
                            RelationName = Safe(() => (string)relation.JoinRelationName),
                        });
            }
            catch (Exception ex) { Warn("join relations", dataSourceName, ex); }
            return relations.Count > 0 ? relations : null;
        }

        private static void Warn(string section, string obj, Exception ex) => Console.Error.WriteLine($"[WARN] Error reading {section} for {obj}: {ex.Message}");

        /// <summary>
        /// The value an AxEdtString reports when its XML declares no StringSize: the constructor
        /// default. The serializer omits a property equal to its default, so a declared 10 and an
        /// undeclared one are the same bytes on disk and the same value here -- and the compiler
        /// treats both the same way, by inheriting. Verified against 10.0.2645, where an explicit
        /// StringSize of 10 appears in none of the 25 332 shipped EDTs.
        /// </summary>
        private const int UnsetStringSize = 10;

        /// <summary>
        /// Microsoft's EDT-level virtual-property resolver, bound by name. Null on a platform
        /// whose assemblies do not carry it. See <see cref="FindStaticHelper"/> for why this is
        /// reflection and not a call.
        /// </summary>
        private static readonly Lazy<System.Reflection.MethodInfo?> ResolveVirtualPropertiesHelper =
            new Lazy<System.Reflection.MethodInfo?>(() => FindStaticHelper(
                "Microsoft.Dynamics.AX.Metadata.MetaModel.Extensions.MetaEdtExtensions",
                "ResolveVirtualProperties", typeof(AxEdt), typeof(IMetadataProvider), typeof(bool)));

        /// <summary>
        /// Microsoft's field-level string-size resolver, bound the same way and for the same
        /// reason.
        /// </summary>
        private static readonly Lazy<System.Reflection.MethodInfo?> GetStringSizeHelper =
            new Lazy<System.Reflection.MethodInfo?>(() => FindStaticHelper(
                "Microsoft.Dynamics.AX.Metadata.MetaModel.Extensions.MetaTableFieldExtensions",
                "GetStringSize", typeof(AxTableFieldString), typeof(IMetadataProvider), typeof(bool)));

        /// <summary>
        /// Finds a public static method by type name and method name, accepting any parameter
        /// list the given argument types fit. Returns null when the type or the method is absent,
        /// which is the signal to take the hand-rolled path.
        ///
        /// Why by name and not by a call. A direct call binds this project to a helper that only
        /// some platform versions ship, and wrapping that call in try/catch does NOT make the
        /// binding optional: the CLR resolves a method token when it JITs the method CONTAINING
        /// the call, so a MissingMethodException surfaces at that method's own call site, one
        /// frame up, and the inner catch never runs. Measured on .NET Framework 4 x64 against an
        /// assembly with the helper removed: the inner catch did not fire, the fallback below it
        /// was unreachable, and the exception escaped into the caller.
        ///
        /// The compile side matters more. The bridge ships as source and is built on each user's
        /// own machine against that machine's PackagesLocalDirectory bin, so a direct call would
        /// not merely lose the fallback on an older platform -- it would fail the build there and
        /// leave the user with no bridge at all, where today they get one that reports the wrong
        /// number. Binding by name keeps both the compile and the fallback intact.
        ///
        /// Both helpers live in Microsoft.Dynamics.AX.Metadata.dll, the same assembly as AxEdt,
        /// which this process has loaded long before anything asks for them -- so the lookup
        /// starts there and only then scans what else is loaded.
        /// </summary>
        private static System.Reflection.MethodInfo? FindStaticHelper(
            string typeName, string methodName, params Type[] argTypes)
        {
            try
            {
                Type? type = null;
                try { type = typeof(AxEdt).Assembly.GetType(typeName, false); } catch { }
                if (type == null)
                {
                    foreach (var asm in AppDomain.CurrentDomain.GetAssemblies())
                    {
                        try { type = asm.GetType(typeName, false); } catch { }
                        if (type != null) break;
                    }
                }
                if (type == null)
                {
                    Console.Error.WriteLine(
                        $"[WARN] {typeName} is absent from this platform's metadata assemblies; " +
                        "falling back to the hand-rolled string-size walk.");
                    return null;
                }

                foreach (var m in type.GetMethods(
                    System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Static))
                {
                    if (m.Name != methodName) continue;
                    var ps = m.GetParameters();
                    if (ps.Length != argTypes.Length) continue;
                    var fits = true;
                    for (var i = 0; i < ps.Length; i++)
                    {
                        if (!ps[i].ParameterType.IsAssignableFrom(argTypes[i])) { fits = false; break; }
                    }
                    if (fits) return m;
                }

                Console.Error.WriteLine(
                    $"[WARN] {typeName}.{methodName} has no overload this bridge can call on this " +
                    "platform; falling back to the hand-rolled string-size walk.");
            }
            catch (Exception ex)
            {
                Warn("bindStaticHelper", $"{typeName}.{methodName}", ex);
            }
            return null;
        }

        /// <summary>Unwraps the TargetInvocationException reflection wraps a callee's throw in.</summary>
        private static Exception Unwrap(Exception ex) =>
            ex is System.Reflection.TargetInvocationException tie && tie.InnerException != null
                ? tie.InnerException
                : ex;

        /// <summary>Where a derived EDT's string size comes from, when it does not declare one.</summary>
        private sealed class InheritedStringSize
        {
            /// <summary>
            /// Last ancestor the walk reached. It is the root of the hierarchy only when
            /// <see cref="ChainComplete"/> is true; null when the EDT is itself a root.
            /// </summary>
            public string? Root;
            /// <summary>Nearest ancestor that declares a StringSize; null when none does.</summary>
            public string? DeclaredBy;
            /// <summary>That ancestor's declared StringSize.</summary>
            public int? Value;
            /// <summary>
            /// True when the walk ended at an EDT that extends nothing. False when it stopped
            /// early -- a dangling Extends, a cycle, or a provider that could not answer -- in
            /// which case <see cref="Root"/> is simply the last thing seen.
            /// </summary>
            public bool ChainComplete;
        }

        /// <summary>
        /// Walks <c>Extends</c> once, recording the end of the hierarchy and the nearest ancestor
        /// that actually declares a StringSize -- the value an undeclared child takes.
        ///
        /// A dangling <c>Extends</c> ends the walk where it breaks -- AmountMST names MoneyMST,
        /// which ships no AxEdt file -- and a name already seen ends it too, so a metadata cycle
        /// cannot spin. Either way the result is marked incomplete rather than passed off as a
        /// root.
        /// </summary>
        private InheritedStringSize FindInheritedStringSize(AxEdt edt, IMetadataProvider prov)
        {
            var found = new InheritedStringSize();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { edt.Name };
            var next = Safe(() => edt.Extends);

            while (!string.IsNullOrEmpty(next))
            {
                if (!seen.Add(next!)) return found;

                var parent = ReadAncestorEdt(next!, prov);
                if (parent == null) return found;

                found.Root = parent.Name;
                if (found.DeclaredBy == null && parent is AxEdtString ps)
                {
                    var size = SafeInt(() => ps.StringSize, UnsetStringSize);
                    if (size != UnsetStringSize)
                    {
                        found.DeclaredBy = parent.Name;
                        found.Value = size;
                    }
                }
                next = Safe(() => parent.Extends);
            }

            found.ChainComplete = true;
            return found;
        }

        /// <summary>
        /// Reads one ancestor for the chain walk, or null when nobody has it.
        ///
        /// The child's own provider answers for very nearly every hop, so it is asked first and
        /// <see cref="PickProvider"/> -- which costs an Exists probe against both providers -- is
        /// only paid when that misses. That case is real (UDE: a custom EDT extending a Microsoft
        /// one), just rare.
        ///
        /// The catch around PickProvider is load-bearing: PickProvider THROWS when a provider
        /// fails, deliberately, so that a single-kind lookup can never report "does not exist"
        /// for "could not look". Here the lookup is a side quest of a read that has already
        /// succeeded, and letting that throw would turn a good EDT read -- or, from MapField, a
        /// whole table's field list -- into an error over an ancestor nobody asked about.
        /// </summary>
        private AxEdt? ReadAncestorEdt(string name, IMetadataProvider prov)
        {
            try { var own = prov.Edts.Read(name); if (own != null) return own; } catch { }

            var other = PickProviderForEdt(name);
            if (other == null || ReferenceEquals(other, prov)) return null;

            try { return other.Edts.Read(name); } catch { return null; }
        }

        /// <summary>
        /// <see cref="PickProvider"/> for an EDT lookup that is a side quest of a read which has
        /// already succeeded, and so must not be able to fail that read. See
        /// <see cref="ReadAncestorEdt"/> for why the throw is swallowed here.
        /// </summary>
        private IMetadataProvider? PickProviderForEdt(string edtName)
        {
            try { return PickProvider(p => p.Edts.Exists(edtName)); } catch { return null; }
        }

        /// <summary>
        /// Fills in the string size a derived EDT inherits rather than declares, so the reported
        /// value is the one X++ compiles against.
        /// </summary>
        private void ResolveInheritedEdtProperties(AxEdt edt, InheritedStringSize inherited, IMetadataProvider prov)
        {
            if (string.IsNullOrEmpty(Safe(() => edt.Extends))) return;

            // Microsoft's own resolver, which encodes a rule a reimplementation would get
            // wrong: a declared size does not always win. Measured over the 182 derived EDTs
            // that declare a size and have a declaring ancestor --
            //   StringSizeIsExtensible = Yes  -> the declaration wins either way
            //                                    (InvoiceId 50 over Num 20; CustInvoiceId 20
            //                                    under InvoiceId 50)
            //   otherwise, declared smaller   -> the ancestor's value wins (4 EDTs: PartyName
            //                                    declares 100 under DirPartyName's 160 and
            //                                    reports 160, ITMJourneyId, TAMRebateInvoice,
            //                                    PSNPurchasingCardProviderName)
            //   otherwise, declared larger    -> UNVERIFIED; no such EDT ships, so this code
            //                                    does not assume a direction and simply lets
            //                                    the resolver decide.
            var helper = ResolveVirtualPropertiesHelper.Value;
            if (helper != null)
            {
                try
                {
                    // isFlightEnabled: false, and the flag is not a detail. With true, an
                    // EDT-level read of CustInvoiceId returns 50 while the FIELD-level resolver
                    // returns 20 for CustInvoiceJour.InvoiceId -- a field typed with that very
                    // EDT -- so the bridge would contradict itself between get_object_info(edt)
                    // and get_object_info(table). With false the two agree at 20. false also
                    // confines this to the actual defect (an undeclared size) rather than
                    // rewriting values an EDT does declare, and the flag changes nothing for any
                    // of the broken cases (ItemFreeTxt 1000, ItemId 20, AccountNumber_IN 20 under
                    // either value).
                    helper.Invoke(null, new object?[] { edt, prov, false });
                    return;
                }
                catch (Exception ex)
                {
                    // The resolver was found but threw. Unlike an absent one -- which is already
                    // handled by helper == null -- this is a genuine per-EDT failure, so it warns
                    // and drops through to the walk rather than being taken as a verdict on the
                    // platform.
                    Warn("resolveVirtualProperties", edt.Name, Unwrap(ex));
                }
            }

            // Fallback: fill in ONLY an undeclared size, from the nearest ancestor that declares
            // one. That is exactly the population the defect affects, and the rule matched the
            // resolver on 148 of 148 such EDTs. It deliberately does not reproduce the rule for
            // a declared-but-smaller value -- leaving a declared number alone is the honest
            // failure mode, and that case covers 4 EDTs in the shipped corpus.
            //
            // NoOfDecimals is left alone throughout. It looks similar but is NOT virtual: a child
            // real EDT may declare its own (AccruedAmountMST_IT declares 2 while its base reports
            // -1), so copying an ancestor's would overwrite a real local value.
            if (edt is AxEdtString derived && inherited.Value.HasValue)
            {
                try
                {
                    if (derived.StringSize == UnsetStringSize)
                    {
                        derived.StringSize = inherited.Value.Value;
                    }
                }
                catch { }
            }
        }

        // ========================
        // DIAGNOSTIC: Probe IMetadataProvider write capability
        // ========================

        private FieldInfoModel MapField(AxTableField field, IMetadataProvider prov)
        {
            var m = new FieldInfoModel
            {
                Name = field.Name,
                FieldType = field.GetType().Name.Replace("AxTableField", ""),
                ExtendedDataType = Safe(() => field.ExtendedDataType),
                Label = Safe(() => field.Label),
                HelpText = Safe(() => field.HelpText),
                Mandatory = IsYes(() => field.Mandatory),
                AllowEdit = Safe(() => field.AllowEdit.ToString()),
            };
            if (field is AxTableFieldString s) m.StringSize = EffectiveFieldStringSize(s, prov);
            if (field is AxTableFieldEnum en) m.EnumType = Safe(() => en.EnumType);
            return m;
        }

        /// <summary>
        /// Set once the field-level resolver has thrown, so a systemic failure puts one line on
        /// stderr instead of one per string field per table read (103 for CustTable alone).
        ///
        /// It gates the WARNING only, never the call. An absent helper is already handled by
        /// binding it by name, so what reaches the catch is a per-field failure -- one malformed
        /// field, a dangling ExtendedDataType -- and letting that permanently downgrade every
        /// later table read in the process would trade a loud narrow fault for a silent wide one.
        /// </summary>
        private bool _fieldStringSizeHelperWarned;

        /// <summary>
        /// The string size a field really has. An EDT-typed field almost never declares its own
        /// size -- it takes the EDT's, and through the EDT its ancestors' -- but the raw property
        /// returns the AxTableFieldString constructor default of 10 regardless. Measured across
        /// ten core tables on 10.0.2645, that was wrong for 310 of 564 string fields (55 %):
        /// InventTable.ItemId reported 10 against a real 20, InventTable.AltConfigId reported 10
        /// against a real 50.
        /// </summary>
        private int EffectiveFieldStringSize(AxTableFieldString field, IMetadataProvider prov)
        {
            var helper = GetStringSizeHelper.Value;
            if (helper != null)
            {
                try
                {
                    // Microsoft's own resolver: field -> EDT -> its ancestors. isFlightEnabled is
                    // passed false to match ReadEdt, so the two agree on the same type; measured,
                    // this resolver returned the same value under either flag for every field
                    // tried (CustInvoiceJour.InvoiceId 20, DirPartyTable.Name 160,
                    // InventTable.ItemId 20).
                    var resolved = helper.Invoke(null, new object?[] { field, prov, false });
                    if (resolved is int size) return size;
                }
                catch (Exception ex)
                {
                    if (!_fieldStringSizeHelperWarned)
                    {
                        _fieldStringSizeHelperWarned = true;
                        Warn("effectiveStringSize", field.Name, Unwrap(ex));
                    }
                }
            }

            // Fallback for a platform without the helper, and for the single field it could not
            // answer for. A field that declares its own size keeps it; otherwise take the field's
            // EDT, and from there the nearest declaring ancestor, exactly as ReadEdt does.
            //
            // Note what "declares its own size" can and cannot mean here. The 10-is-unset
            // argument was MEASURED for EDTs (no explicit 10 among the 25 332 shipped) and is
            // only carried over to fields, where it rests on the AxTableFieldString constructor
            // default alone. A field that really did declare 10 over a 20-character EDT would be
            // reported as 20 on this path. Microsoft's resolver above has no such gap, so this
            // costs nothing on a current platform.
            var declared = SafeInt(() => field.StringSize, UnsetStringSize);
            if (declared != UnsetStringSize) return declared;

            var edtName = Safe(() => field.ExtendedDataType);
            if (!string.IsNullOrEmpty(edtName))
            {
                var edtProv = PickProviderForEdt(edtName!) ?? prov;
                AxEdt? edt = null;
                try { edt = edtProv.Edts.Read(edtName!); } catch { }
                if (edt != null)
                {
                    if (edt is AxEdtString es)
                    {
                        var own = SafeInt(() => es.StringSize, UnsetStringSize);
                        if (own != UnsetStringSize) return own;
                    }
                    var inherited = FindInheritedStringSize(edt, edtProv);
                    if (inherited.Value.HasValue) return inherited.Value.Value;
                }
            }
            return declared;
        }
    }
}
