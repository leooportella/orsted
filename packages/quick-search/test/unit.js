const test = require('node:test'), assert = require('node:assert'), path = require('path');
const L = path.join(__dirname, '../extension/client/lib');
const P = require(L + '/prfpset.js'), Plan = require(L + '/plan.js'), Curves = require(L + '/curves.js');
const T = 254016000000, tb = T / 60;
const XML = `<?xml version="1.0" encoding="UTF-8" ?>
<PremiereData Version="3">
	<Tree ObjectID="1" ClassID="x" Version="1">
		<RootBin ObjectRef="2"/>
	</Tree>
	<BinTreeItem ObjectID="2" ClassID="x" Version="1">
		<Items Version="1">
			<Item Index="0" ObjectRef="3"/>
		</Items>
	</BinTreeItem>
	<BinTreeItem ObjectID="3" ClassID="x" Version="1">
		<TreeItemBase Version="1">
			<Name>Tom &amp;amp; Jerry</Name>
		</TreeItemBase>
		<Items Version="1">
			<Item Index="0" ObjectRef="4"/>
			<Item Index="1" ObjectRef="14"/>
		</Items>
	</BinTreeItem>
	<TreeItem ObjectID="4" ClassID="x" Version="1">
		<TreeItemBase Version="1">
			<Name>Fade</Name>
			<Data ObjectRef="5"/>
		</TreeItemBase>
	</TreeItem>
	<FilterPresetItem ObjectID="5" ClassID="x" Version="1">
		<FilterPresets Version="1">
			<FilterPreset Index="0" ObjectRef="6"/>
		</FilterPresets>
	</FilterPresetItem>
	<FilterPreset ObjectID="6" ClassID="x" Version="1">
		<Component ObjectRef="7"/>
		<Type>1</Type>
		<AnchorInPoint>1000000000000</AnchorInPoint>
		<AnchorOutPoint>1254016000000</AnchorOutPoint>
		<FilterMatchName>AE.ADBE Test</FilterMatchName>
	</FilterPreset>
	<VideoFilterComponent ObjectID="7" ClassID="x" Version="1">
		<Component Version="1">
			<Params Version="1">
				<Param Index="0" ObjectRef="8"/>
				<Param Index="1" ObjectRef="9"/>
			</Params>
			<DisplayName>Test</DisplayName>
		</Component>
	</VideoFilterComponent>
	<VideoComponentParam ObjectID="8" ClassID="x" Version="1">
		<Name>Amount</Name>
		<ParameterControlType>2</ParameterControlType>
		<LowerBound>0</LowerBound>
		<UpperBound>100</UpperBound>
		<StartKeyframe>-91445760000000000,0.,0,0,0,0,0,0</StartKeyframe>
		<Keyframes>1000000000000,0.,0,0,0,0,0,0;1254016000000,100.,0,0,0,0,0,0;</Keyframes>
	</VideoComponentParam>
	<VideoComponentParam ObjectID="9" ClassID="x" Version="1">
		<Name>On</Name>
		<ParameterControlType>4</ParameterControlType>
		<StartKeyframe>-91445760000000000,true,0,0,0,0,0,0</StartKeyframe>
	</VideoComponentParam>
	<TreeItem ObjectID="14" ClassID="x" Version="1">
		<TreeItemBase Version="1">
			<Name>Title</Name>
			<Data ObjectRef="15"/>
		</TreeItemBase>
	</TreeItem>
	<FilterPresetItem ObjectID="15" ClassID="x" Version="1">
		<FilterPresets Version="1">
			<FilterPreset Index="0" ObjectRef="16"/>
		</FilterPresets>
	</FilterPresetItem>
	<FilterPreset ObjectID="16" ClassID="x" Version="1">
		<Component ObjectRef="17"/>
		<FilterMatchName>AE.ADBE Text</FilterMatchName>
	</FilterPreset>
	<VideoFilterComponent ObjectID="17" ClassID="x" Version="1">
		<DisplayName>Text</DisplayName>
	</VideoFilterComponent>
</PremiereData>
`;
const clip = { inPoint: 15 * tb, start: 0, end: 120 * tb, tb, audio: false, channels: 0 };

test('preset index keeps names, folders and limits', () => {
  const l = P.index(XML, () => false);
  assert.deepEqual(l.map(p => [p.name, p.path.join('/'), p.animated, p.limits.length]), [['Fade', 'Tom & Jerry', true, 0], ['Title', 'Tom & Jerry', false, 1]]);
});
test('keyframes anchor to the clip in-point', () => {
  const e = P.detail(P.reader(XML), '5'), b = Plan.build(e, clip).effects[0];
  assert.equal(b.matchName, 'AE.ADBE Test'); assert.deepEqual(b.params[0].keys.map(k => [Math.round(k[0] / tb), k[1]]), [[15, 0], [75, 100]]); assert.equal(b.params[1].v, true);
});
test('anchor to the out-point and scale to the clip', () => {
  const [e] = P.detail(P.reader(XML), '5'), at = t => Plan.build([Object.assign({}, e, { timing: t })], clip).effects[0].params[0].keys.map(k => Math.round(k[0] / tb));
  assert.deepEqual(at('out'), [75, 135]); assert.deepEqual(at('scale'), [15, 135]);
});
test('damaged and foreign files are reported', () => { assert.throws(() => P.index('hello', () => true), /not a Premiere preset/); assert.throws(() => P.index(XML.slice(0, 1500), () => true), /damaged/); });
test('hold and linear curves', () => {
  assert.equal(Curves.at([{ t: 0, v: 1, i: 4 }, { t: T, v: 9, i: 4 }], T / 2), 1); assert.equal(Curves.at([{ t: 0, v: 0, i: 0 }, { t: T, v: 10, i: 0 }], T / 4), 2.5);
});
test('a path never overshoots its end', () => {
  const p = (t, v, o) => Object.assign({ t, v, i: 5, iv: 0, ii: 1, ov: 0, oi: 1 / 3, ti: [0, 0], to: [0, 0] }, o);
  const k = [p(0, [0.5, 2.777777671813965], { ov: 46.90664281253312, oi: 0.09177641712607329, to: [0, -0.37962961196899414] }), p(45.30888 * tb, [0.5, 0.5], { ti: [0, 0.37962961196899414] })];
  assert.ok(Math.abs(Curves.at(k, 5 * tb)[1] - 0.90577535700622) < 1e-4); assert.ok(Math.abs(Curves.at(k, 11 * tb)[1] - 0.63720814253416) < 1e-4);
});
test('whole-number controls drop the fraction toward zero', () => {
  const l = v => ({ t: 0, v, i: 5, iv: 0, ii: 0.3, ov: 0, oi: 0.3 }), b = Plan.bake([l(0), Object.assign(l(-10), { t: T / 6 })], '1', Object.assign({}, clip, { inPoint: 0 }), [-100, 100]).keys.map(q => q[1]);
  assert.ok(b.every(Number.isInteger)); assert.equal(Math.abs(b[1]), 0);
});
test('eased segments become one key per frame within limits', () => {
  const k = [{ t: 0, v: 0, i: 5, iv: 0, ii: 0.5, ov: 900, oi: 0.5 }, { t: T, v: 100, i: 5, iv: 0, ii: 0.5, ov: 0, oi: 0.5 }];
  const b = Plan.bake(k, '2', Object.assign({}, clip, { inPoint: 0 }), [0, 100]); assert.equal(b.keys.length, 61); assert.ok(b.keys.every(q => q[1] >= 0 && q[1] <= 100));
});
