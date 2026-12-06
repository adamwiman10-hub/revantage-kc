// Local bid pages rarely publish an industry (NAICS) code. This guesses one
// from the words in the title and description, so local listings can still be
// matched by industry. The first rule that matches wins, most specific first.
const RULES = [
  [/\b(consult(ing|ant)|professional services|master (space )?plan|planning services|feasibility|study|audit|training|lobby|legal services|insurance|brokerage|financial advis)/i, '541611'],
  [/\b(software|network|computer|cyber|information technology|\bit services|data center|telecom|website|vmware|access switch|penetration test|information management system|subscription renewal)/i, '541512'],
  [/\b(pest|extermin|rodent|termite)/i, '561710'],
  [/\bjanitorial|custodial|cleaning services?|\bclean(ing)? (of|for)|carpet clean|floor care|window washing|day porter/i, '561720'],
  [/\bmow(ing)?\b|landscap|grounds? maint|\btree (trim|removal|work|service)|snow (and ice )?removal|turf|irrigation/i, '561730'],
  [/\broof(s|ing)?\b/i, '238160'],
  [/\b(traffic signals?|street ?lights?|lighting|electrical|generator|wiring|fiber optic)/i, '238210'],
  [/\b(hvac|plumbing|boiler|chiller|mechanical|heating|air condition|cooling tower)/i, '238220'],
  [/\b(masonry|brick|tuckpoint|stone restoration|historic restoration)/i, '238140'],
  [/\b(cabinet|casework|millwork|countertop|architectural woodwork)/i, '337212'],
  [/\b(structural steel|steel fabrication|welding|railings?|metal fabrication|ornamental)/i, '332312'],
  [/\b(sidewalks?|curbs?|ada ramps?|concrete|flatwork)/i, '238110'],
  [/\b(asphalt|paving|pavement|resurfac|seal ?coat|coldmill|mill and overlay|chip seal|parking lots?|street (repair|improvement)s?)/i, '237310'],
  [/\b(bridge|culvert|highway|interchange|guardrail|roadway|trails?\b|complete streets?|streetscape)/i, '237310'],
  [/\b(excavat|grading|site prep|demolition|drainage|storm ?water|stormwater|sewer|water main|water line|sanitary)/i, '237110'],
  [/\b(renovation|remodel|construction|build-?out|addition|design[- ]?build|rehab(ilitation)?|fenc(e|ing)|control tower|facility improvements?|tenant finish|structural repairs?|parking garage)/i, '236220'],
  [/\b(security guard|guard services?|security services?|access control|surveillance|cameras?|alarm)/i, '561612'],
  [/\b(engineering|surveying|design services|inspection services|geotechnical|materials testing|architect)/i, '541330'],
  [/\b(equipment rental|rent(al)? of|lease of (equipment|vehicles)|crane rental)/i, '532412'],
  [/\b(printing|signage|\bsigns?\b|banners?|publications?)/i, '323111'],
  [/\b(catering|food service|meals?|concessions?|vending)/i, '722320'],
  [/\b(waste|trash|refuse|recycl|hauling|disposal|dumpster|tires?\b|landfill)/i, '562111'],
];

export function guessNaics(s) {
  for (const [re, code] of RULES) if (re.test(s || '')) return code;
  return '';
}
