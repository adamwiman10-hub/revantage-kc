// Stands in for node:fs in the demo: returns sample SAM.gov listings dated from today.
const day = (n, h = 14) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return d.toISOString(); };
const L = [
  ['a1', 'Janitorial Services for Federal Building, Kansas City', 'GENERAL SERVICES ADMINISTRATION.PUBLIC BUILDINGS SERVICE.PBS R6', 'Combined Synopsis/Solicitation', 24, '561720', 'SBA', 'Total Small Business Set-Aside (FAR 19.5)', 'Kansas City', 'MO'],
  ['b2', 'Floor Care and Carpet Cleaning, IRS Campus', 'TREASURY, DEPARTMENT OF THE.INTERNAL REVENUE SERVICE', 'Combined Synopsis/Solicitation', 15, '561740', '', '', 'Kansas City', 'MO'],
  ['c3', 'Grounds Maintenance and Snow Removal, Fort Leavenworth', 'DEPT OF DEFENSE.DEPT OF THE ARMY.MICC FORT LEAVENWORTH', 'Solicitation', 37, '561730', 'SDVOSBC', 'Service-Disabled Veteran-Owned Small Business (SDVOSB) Set-Aside', 'Fort Leavenworth', 'KS'],
  ['d4', 'Roof Replacement, Building 12, VA Medical Center', 'VETERANS AFFAIRS, DEPARTMENT OF.VETERANS AFFAIRS, DEPARTMENT OF.NETWORK CONTRACT OFFICE 15', 'Presolicitation', 48, '238160', '', '', 'Leavenworth', 'KS'],
  ['e5', 'Snow and Ice Removal, Richards-Gebaur Reserve Center', 'DEPT OF DEFENSE.DEPT OF THE NAVY.NAVFAC MIDWEST', 'Solicitation', 9, '561730', 'SBA', 'Total Small Business Set-Aside (FAR 19.5)', 'Belton', 'MO'],
  ['f6', 'Lawn Mowing and Landscaping, Social Security Office', 'SOCIAL SECURITY ADMINISTRATION.OFFICE OF ACQUISITION AND GRANTS', 'Combined Synopsis/Solicitation', 21, '561730', '', '', 'Overland Park', 'KS'],
  ['g7', 'Custodial Services, Federal Aviation Administration Center', 'TRANSPORTATION, DEPARTMENT OF.FEDERAL AVIATION ADMINISTRATION', 'Solicitation', 31, '561720', 'WOSB', 'Women-Owned Small Business (WOSB) Program Set-Aside', 'Olathe', 'KS'],
  ['h8', 'HVAC Preventive Maintenance, Federal Reserve Facility', 'GENERAL SERVICES ADMINISTRATION.PUBLIC BUILDINGS SERVICE.PBS R6', 'Sources Sought', 28, '238220', 'SBA', 'Total Small Business Set-Aside (FAR 19.5)', 'Kansas City', 'MO'],
  ['i9', 'Pest Control Services, USDA Facility', 'AGRICULTURE, DEPARTMENT OF.AGRICULTURAL RESEARCH SERVICE', 'Combined Synopsis/Solicitation', 18, '561710', '', '', 'Manhattan', 'KS'],
  ['j0', 'Award: Custodial Services', 'GENERAL SERVICES ADMINISTRATION.PBS', 'Award Notice', -1, '561720', '', '', 'Kansas City', 'MO'],
];
const data = { totalRecords: L.length, opportunitiesData: L.map(([id, title, path, type, due, naics, code, desc, city, state]) => ({
  noticeId: 'demo-' + id, title, solicitationNumber: 'DEMO-' + id.toUpperCase(), fullParentPathName: path, postedDate: day(-3).slice(0, 10), type,
  responseDeadLine: due > 0 ? day(due) : null, naicsCode: naics, typeOfSetAside: code, typeOfSetAsideDescription: desc, active: 'Yes',
  placeOfPerformance: { city: { name: city }, state: { code: state } }, uiLink: 'https://sam.gov/search/?index=opp' })) };
export default { readFile: async () => JSON.stringify(data) };
export const readFile = async () => JSON.stringify(data);
