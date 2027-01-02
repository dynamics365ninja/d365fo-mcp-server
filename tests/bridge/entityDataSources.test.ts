/**
 * get_object_info on a data entity must list its data sources, including the nested ones.
 *
 * AxDataEntityView has no DataSources property of its own. Its data sources live on
 * ViewMetadata (an AxQuerySimple), exactly like AxView. The entity reader asked for
 * `de.DataSources`, which threw a RuntimeBinderException on every entity, so the data
 * sources line was always empty and the bridge log carried
 * "'AxDataEntityView' does not contain a definition for 'DataSources'".
 *
 * Ground truth (Microsoft.Dynamics.AX.Metadata.dll, read by reflection):
 *   AxDataEntityView.ViewMetadata : AxQuerySimple
 *   AxQuerySimpleRootDataSource.DataSources : KeyedObjectCollection<AxQuerySimpleEmbeddedDataSource>
 *   AxQuerySimpleEmbeddedDataSource.DataSources / JoinMode
 * so a shipped entity such as CustCustomerV3Entity (CustTable with DirPartyTable and
 * further joins underneath) only shows its joined tables when the reader recurses.
 */

import { describe, it, expect } from 'vitest';
import { READ_SERVICE_CS, readStripped, methodBody } from './csharpSource';

const src = readStripped(READ_SERVICE_CS);

describe('data entity data sources (bridge)', () => {
  it('reads the entity data sources from ViewMetadata, not from the entity', () => {
    const body = methodBody(src, 'public DataEntityInfoModel? ReadDataEntity(');
    expect(body).not.toMatch(/\bde\.DataSources\b/);
    expect(body).toMatch(/AddQueryDataSources\(\s*de\.ViewMetadata\?\.DataSources/);
  });

  it('the view reader uses the same helper', () => {
    const body = methodBody(src, 'public ViewInfoModel? ReadView(');
    expect(body).toMatch(/AddQueryDataSources\(\s*dv4\.ViewMetadata\?\.DataSources/);
  });

  it('the helper recurses into child data sources and records the parent', () => {
    const body = methodBody(src, 'private static void AddQueryDataSources(');
    expect(body).toMatch(/children\s*=\s*ds\.DataSources/);
    expect(body).toMatch(/AddQueryDataSources\(\s*children\s*,\s*name\s*,\s*into\s*\)/);
    expect(body).toMatch(/JoinSource\s*=\s*parent/);
  });

  it('the helper reads the join mode, the join fields and the ranges of each data source', () => {
    const body = methodBody(src, 'private static void AddQueryDataSources(');
    expect(body).toMatch(/LinkType\s*=[^,]*ds\.JoinMode/);
    expect(body).toMatch(/Ranges\s*=\s*ReadRanges\(\s*ds\s*,/);
    expect(body).toMatch(/Relations\s*=[^,]*ReadJoinRelations\(\s*ds\s*,/);
    expect(body).toMatch(/UseRelations\s*=[^,]*ds\.UseRelations/);
  });
});
