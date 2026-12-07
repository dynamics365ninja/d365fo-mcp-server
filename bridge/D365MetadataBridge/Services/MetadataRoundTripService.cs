using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.Serialization;
using System.Text;
using System.Xml;
using Microsoft.Dynamics.AX.Metadata.MetaModel;

namespace D365MetadataBridge.Services
{
    /// <summary>
    /// Reads AOT XML documents with the metamodel's data contracts (the same
    /// DataContractSerializer contract the disk provider deserializes files with) and
    /// serializes the result again with the platform's MetadataSerializer.
    ///
    /// A DataContractSerializer skips an element that appears after a member it has
    /// already passed, without an error. Comparing a written document with its round
    /// trip therefore shows which elements the platform never read. The comparison
    /// itself happens on the TypeScript side; this service only does the two
    /// conversions, so it stays type-agnostic: the root element names the metamodel
    /// class (AxTable, AxSecurityPrivilege, ...).
    /// </summary>
    public static class MetadataRoundTripService
    {
        private static readonly ConcurrentDictionary<Type, DataContractSerializer> Serializers =
            new ConcurrentDictionary<Type, DataContractSerializer>();

        public static object RoundTrip(IList<string> documents)
        {
            return new { results = documents.Select(RoundTripOne).ToArray() };
        }

        private static object RoundTripOne(string xml)
        {
            try
            {
                // Files written by Visual Studio start with a byte order mark.
                xml = xml.TrimStart('﻿');
                var root = RootElementName(xml);
                var type = root == null ? null : typeof(AxTable).Assembly.GetType("Microsoft.Dynamics.AX.Metadata.MetaModel." + root);
                if (type == null)
                    return new { ok = false, root, error = $"No metamodel class for root element '{root}'" };

                var serializer = Serializers.GetOrAdd(type, t => new DataContractSerializer(t));
                object? obj;
                var bytes = Encoding.UTF8.GetBytes(xml);
                using (var reader = XmlDictionaryReader.CreateTextReader(bytes, XmlDictionaryReaderQuotas.Max))
                    obj = serializer.ReadObject(reader);
                if (obj == null)
                    return new { ok = false, root, error = "The document deserialized to null" };

                var again = new Microsoft.Dynamics.AX.Metadata.Core.IO.MetadataSerializer().SerializeObject(obj);
                return new { ok = true, root, xml = again };
            }
            catch (Exception ex)
            {
                return new { ok = false, root = (string?)null, error = ex.Message };
            }
        }

        private static string? RootElementName(string xml)
        {
            using (var reader = XmlReader.Create(new StringReader(xml), new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit }))
            {
                reader.MoveToContent();
                return reader.NodeType == XmlNodeType.Element ? reader.LocalName : null;
            }
        }
    }
}
