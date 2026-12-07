// The landing page's example route: a real 17 km cycling loop from East Coast Park (Area C) out to
// Bedok Jetty and back inland, planned once with Mapbox Directions (cycling profile) on
// 2026-12-07 and embedded here, so the hero loads one static map image and nothing else.
export const HERO_ROUTE = {
  /** Google-encoded polyline (precision 5) of the route. */
  polyline: "s||FsmfyRF~@JXLRRXRb@`@|@Jf@A`@DPHl@Ll@XrAPhAf@pAGDy@BsAFo@N]^WGT_@v@eBD_ACi@Ic@K]Ye@_@a@]WiAm@g@Wi@Ys@c@OOWa@S]M_@YoBy@_F[{Ac@{BIg@W{AUmAqAaHa@yBWwAIa@Mq@AGMs@Os@Qs@_@qB]eByBqLU}Ai@mCSmAKe@A?E[]kBCKWkAOs@EMw@eCgA_C}AmDc@kAKWGOWq@k@{Bg@_Cc@{BKo@SyAKy@Ky@AMAK?MAK?O@Q@O@OBI@IBI@IBIHSL]v@gBFQFQDQBQ@Q@S@OAWASCSEQGYIUMUMSSYSUUS_@WCC_@Uy@i@o@a@OKIGECEEIIIIGKGKGKIQGSEQK]CKIc@c@{Bm@mDCQCSASAQ?SAQ@S?_@?G?A?C?CACAGAEAECCACCAAACAAAKCCACCAAAAAAAA?AAAm@{Cc@wBeAgGSmAEWGk@KcAEk@Ci@Ck@?CCg@Ak@?WASAm@@k@?a@@c@?c@Ba@@Q?QBQ@S@OBQDa@Da@Fa@RkAf@yCBQ@G?I@G?G?C?CAE?C?C?CAC?CAC?CCGEOCGCINGeAsDUcAa@kAW_AO_@MOKKEOEMISiAuDa@}AsAmEs@_CK]EOI]YmBEu@EKg@y@]q@Y{@Ma@e@oBc@sCSB]mAuC|@J^xGhT@H@R@F`AbD`EvMUXADFP?BgATCEGGcC}CGCECmWoCqBQOD?Br@jC@HBNBL@J^bCBNDRTt@Jl@BPHb@\\zA@THRBL\\dCBZPPILEJQLSJQJBPDVBNGPKXIASB}@b@EF_A`@I?m@PuEbA_AT}@\\IDWPa@\\[^QZM\\Mb@G\\Ch@?f@BRLhAXzBBNFLDHEJABI@M@K@@J?L@HEHILFJC^DfABZNpADdAFPBB@FBX@F@RA@EBI@KDCDDf@?FFR@H?L?b@@x@@\\?B?JDL@P@HDX@J?D@D?X@F@FBf@DZ@BBDJBBb@@N@LEFCBABAL@HDd@Bj@?PDBL@?L@HNhB?FCHC@@LDR@JK?YB_BLYBk@Di@BS@G?]BI?M@c@Bw@HcAHBXFx@@RZbCDDFBD?HAz@In@I`@EPCJARAB?BDBX@JBDD?PC`@EE]@CBAr@K@@@?B\\?@B?rCYJAJCHAY_BACBCBAB?D?Jn@Nt@VhAVfA?@`@jB?BDVv@|Db@rBX\\FBBKPHZDZ@tDOtBQfAKAIvAMv@CpBWPCzAS^Q^WDFFHFBB?D?PC?NBV@L@`@D|@Bf@?V@Z@P@n@@`@Bd@F`ADj@Dd@@V@J@HHd@Hl@Fb@Ff@VfALj@BN^pBJp@Fx@Fl@BVFt@D`@Fr@BR@D?DJ`A@JJbABZDb@Ff@Dd@D^Fl@Fh@BRLrADT@DF^Dd@Hj@DTFVJ`@\\bAX~@FP@Fv@dCJ^BHDh@Bh@Dn@Fv@Fv@?BDRLZZ|@DHBHvBjGBJBFn@lBPh@ZfAH\\BLf@bE?FP~AN|@XhC^MDAPGNEj@Sn@SFA?BF`@LfA@HL`APvABRF^BRTdB@J@L@FDTNtABLFh@Hn@Jx@R`BBP@BFh@\\nCEByAd@[FODc@HZdCBJDVFPNb@Nb@Nb@d@|@@Bh@`AV^Tb@HLT`@~@zANVd@x@FJzAjCDFBFLK`Ao@bBoAz@i@HGFEd@[JIBCBA`@_@JKXQHEVOLKVMJEJGXQTMTQPKTOVQPK^UHENKl@[JEL?HBDDDFPXJGBCDCDAB?DB?B?Ff@S~@WVGlCu@Mw@DiA\\m@`@m@\\_@n@OrAGx@CFEg@qAQiAYsAMm@Im@EQ@a@Kg@a@}@Sc@SYMSKYG_A",
  /** Start/finish of the loop (lng, lat). */
  start: [103.9128, 1.2999] as const,
  distanceKm: 17.2,
  /** At an easy 25 km/h. */
  minutes: 41,
};

/** The map is a fixed size: this is the image's size in CSS pixels (it's fetched at 2x). */
export const HERO_MAP_SIZE = { width: 500, height: 440 } as const;

/** Mapbox Static Images URL for the hero, in the site's dark or light map style. */
export function heroMapUrl(token: string, theme: "dark" | "light"): string {
  const style = theme === "dark" ? "dark-v11" : "light-v11";
  const path = `path-5+fc4c02-0.95(${encodeURIComponent(HERO_ROUTE.polyline)})`;
  const pin = `pin-s-s+fc4c02(${HERO_ROUTE.start[0]},${HERO_ROUTE.start[1]})`;
  const { width, height } = HERO_MAP_SIZE;
  return `https://api.mapbox.com/styles/v1/mapbox/${style}/static/${path},${pin}/auto/${width}x${height}@2x?padding=60,40,90,40&access_token=${encodeURIComponent(token)}`;
}
