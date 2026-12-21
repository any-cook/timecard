// ============================================================
// payroll.js — 給与計算ロジック（画面から独立した純粋関数）
// 給与明細・月次集計・給与確定はすべてこの computePayslipData を使う
// ============================================================

// ------------------------------------------------------------
// 時給・月給の履歴：pay_history = [{from:'YYYY-MM-DD', wage:1100} , {from:..., monthly_salary:...}]
// その日に適用される金額を返す（履歴が無ければ現在の登録値）
// ------------------------------------------------------------
function payValueAt(staff, field, dateStr){
  var hist = (staff.pay_history || []).filter(function(e){ return e && e.from && e[field] !== undefined && e[field] !== null; });
  if(!hist.length) return Number(staff[field]) || 0;
  hist = hist.slice().sort(function(a,b){ return a.from < b.from ? -1 : (a.from > b.from ? 1 : 0); });
  var v = null;
  hist.forEach(function(e){ if(e.from <= dateStr) v = e[field]; });
  if(v === null) v = hist[0][field]; // 履歴より前の日付は最初の金額
  return Number(v) || 0;
}
function wageAt(staff, dateStr){ return payValueAt(staff, 'wage', dateStr); }
function salaryAt(staff, dateStr){ return payValueAt(staff, 'monthly_salary', dateStr); }

// 打刻から計算した勤務時間の合計（給与計算と同じ計算）
function sumClockedMinutes(staff, records){
  return (records||[]).filter(function(r){ return r.staff_id === staff.id; }).reduce(function(sum, r){
    var out = r.clock_out_actual || r.clock_out_calc;
    if(!out) return sum;
    var lb = r.lunch_break !== undefined ? r.lunch_break : staff.lunch_break;
    return sum + calcWorkMinutes(r.clock_in_calc, out, lb, r.lunch_start || staff.lunch_start, r.lunch_end || staff.lunch_end);
  }, 0);
}

// 有休1件の時間（時間数が未入力なら 日数 × 1日の有休時間）
function leaveHoursOf(staff, l){
  var h = parseFloat(l.hours);
  if(h > 0) return h;
  var def = parseFloat(staff.paid_leave_hours) || (staff.type === 'employee' ? 6 : 7.5);
  return (parseFloat(l.days) || 1) * def;
}
// その月の有休の集計（日数・分・時給スタッフの有休手当）
function monthLeaveSummary(staff, leaves, year, month){
  var ym = year + '-' + _pad2(month), days = 0, mins = 0, wageMins = 0;
  (leaves||[]).filter(function(l){ return l.staff_id === staff.id && l.type === 'use' && l.date && l.date.indexOf(ym) === 0; })
    .forEach(function(l){
      var m = Math.round(leaveHoursOf(staff, l) * 60);
      days += parseFloat(l.days) || 0; mins += m;
      if(staff.type === 'hourly') wageMins += m * wageAt(staff, l.date);
    });
  return { days: days, mins: mins, pay: staff.type === 'hourly' ? Math.ceil(wageMins / 60) : 0 };
}

// ------------------------------------------------------------
// 平均賃金（有休手当用）
//   1日分 ＝ 直前3か月の賃金総額 ÷（その期間の暦日数 − 1日）
//   最低保障 ＝ 賃金総額 ÷ 実際に働いた日数 × 60%
//   高い方を使い、1銭未満は切り捨て
//   months: [{ year, month, totalPay, workDays }]（直前3か月分）、calDays: 期間の暦日数
// ------------------------------------------------------------
function calcAverageDailyWage(months, calDays){
  var total = 0, workDays = 0;
  (months||[]).forEach(function(x){ total += x.totalPay || 0; workDays += x.workDays || 0; });
  if(total <= 0 || calDays <= 1) return null;
  var divisor = calDays - 1;
  var byCal = Math.floor(total * 100 / divisor) / 100;
  var byWork = workDays > 0 ? Math.floor(total * 60 / workDays) / 100 : 0;   // ×60% を銭単位で
  return { daily: Math.max(byCal, byWork), byCal: byCal, byWork: byWork, total: total,
           calDays: calDays, divisor: divisor, workDays: workDays, usedMinimum: byWork > byCal, months: months };
}
// 有休手当 ＝ 平均賃金 × 有休日数（1円未満切り上げ）
function leavePayByAverage(daily, days){
  return Math.ceil(Math.round(daily * 100 * (days || 0)) / 100);
}

// ------------------------------------------------------------
// 年次有給休暇の付与（労働基準法39条）
//   初回：入社日から6か月後、その後は1年ごと
//   通常（週5日以上・年217日以上）：10,11,12,14,16,18,20日
//   比例付与（年間の出勤日数）：169〜216日／121〜168日／73〜120日／48〜72日
// ------------------------------------------------------------
var LEAVE_GRANT_TABLE = {
  normal: [10,11,12,14,16,18,20],
  d4:     [7,8,9,10,12,13,15],
  d3:     [5,6,6,8,9,10,11],
  d2:     [3,4,4,5,6,6,7],
  d1:     [1,2,2,2,3,3,3]
};
function addMonthsStr(dateStr, n){
  var p = dateStr.split('-').map(Number);
  var y = p[0], m = p[1] - 1 + n, d = p[2];
  y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
  var last = new Date(y, m + 1, 0).getDate();
  return y + '-' + _pad2(m + 1) + '-' + _pad2(Math.min(d, last));
}
// 付与日の一覧（入社日から asOf の1年後まで）。index 0 = 勤続6か月
function leaveGrantDates(hireDate, untilStr){
  var list = [];
  if(!hireDate) return list;
  for(var i=0; i<60; i++){
    var g = addMonthsStr(hireDate, 6 + 12 * i);
    if(g > untilStr) break;
    list.push({ index: i, date: g, years: i === 0 ? 0.5 : i + 0.5 });
  }
  return list;
}
// 年間の出勤日数から付与日数を決める（社員は常に通常）
function leaveGrantDaysFor(index, annualDays, fullTime){
  var i = Math.min(index, 6), key;
  if(fullTime || annualDays >= 217) key = 'normal';
  else if(annualDays >= 169) key = 'd4';
  else if(annualDays >= 121) key = 'd3';
  else if(annualDays >= 73) key = 'd2';
  else if(annualDays >= 48) key = 'd1';
  else return { days: 0, key: 'none' };
  return { days: LEAVE_GRANT_TABLE[key][i], key: key };
}
var LEAVE_GRANT_LABEL = { normal:'通常', d4:'週4日相当', d3:'週3日相当', d2:'週2日相当', d1:'週1日相当', none:'付与なし（年48日未満）' };

// ある付与日の判定（判定期間の出勤日数から付与日数を出す）
//   workDates: 出勤した日付（有休取得日を含む）の配列、today: 今日
function evaluateLeaveGrant(staff, grant, workDates, today){
  var periodStart = grant.index === 0 ? staff.hire_date : addMonthsStr(grant.date, -12);
  var periodEnd = (function(){ var d = parseDate(grant.date); d.setDate(d.getDate()-1);
    return d.getFullYear()+'-'+_pad2(d.getMonth()+1)+'-'+_pad2(d.getDate()); })();
  var countEnd = periodEnd < today ? periodEnd : today;
  var uniq = {};
  (workDates||[]).forEach(function(ds){ if(ds >= periodStart && ds <= countEnd) uniq[ds] = true; });
  var counted = Object.keys(uniq).length;
  var totalSpan = Math.round((parseDate(periodEnd) - parseDate(periodStart)) / 86400000) + 1;
  var elapsed = countEnd < periodStart ? 0 : Math.round((parseDate(countEnd) - parseDate(periodStart)) / 86400000) + 1;
  var projected = (elapsed > 0 && elapsed < totalSpan) ? Math.round(counted * totalSpan / elapsed) : counted; // 期間途中なら見込み
  var annual = grant.index === 0 ? projected * 2 : projected; // 初回は6か月分なので2倍で年換算
  var fullTime = staff.type === 'employee';
  var r = leaveGrantDaysFor(grant.index, annual, fullTime);
  return { date: grant.date, index: grant.index, years: grant.years, periodStart: periodStart, periodEnd: periodEnd,
           counted: counted, projected: projected, annual: annual, isEstimate: countEnd < periodEnd,
           days: r.days, key: r.key, label: LEAVE_GRANT_LABEL[r.key] };
}

// ------------------------------------------------------------
// 賃金台帳：1か月分の明細（computePayslipData の結果）から台帳の1列分を作る
//   時間外＝1日8時間を超えた分、休日労働＝日曜日の勤務、深夜＝22時〜翌5時の勤務（打刻から計算）
// ------------------------------------------------------------
function _minsOverlap(a1, a2, b1, b2){ return Math.max(0, Math.min(a2, b2) - Math.max(a1, b1)); }
function ledgerFromPayslip(d){
  var over = 0, holiday = 0, night = 0;
  if(d.manualMins === null){
    d.dayRows.forEach(function(x){
      var r = x.record, mins = x.mins || 0;
      if(!mins) return;
      over += Math.max(0, mins - 480);
      if(parseDate(r.date).getDay() === 0) holiday += mins;
      var out = r.clock_out_actual || r.clock_out_calc;
      if(r.clock_in_calc && out){
        var s = timeToMinutes(r.clock_in_calc), e = timeToMinutes(out);
        if(e < s) e += 1440;
        night += _minsOverlap(s, e, 0, 300) + _minsOverlap(s, e, 1320, 1740);
      }
    });
  }
  var wages = {};
  d.dayRows.forEach(function(x){ if(x.wage) wages[x.wage] = true; });
  var wl = Object.keys(wages).map(Number).sort(function(a,b){ return a-b; });
  if(d.staff.type === 'hourly' && !wl.length && d.wageUsed) wl = [d.wageUsed];
  return {
    year: d.year, month: d.month, periodStart: monthStartStr(d.year, d.month), periodEnd: monthEndStr(d.year, d.month),
    workDays: d.workDays, workMins: d.totalMins, overtimeMins: over, holidayMins: holiday, nightMins: night,
    leaveDays: d.monthUsed || 0, leaveMins: d.leaveMins || 0, wages: wl,
    grossPay: d.grossPay, basicLabel: d.psType === 'officer' ? '役員報酬' : '基本給',
    leavePay: d.leavePay || 0, commuteTaxFree: d.commute.taxFree, commuteTaxable: d.commute.taxable,
    contributionBonus: d.contributionBonus || 0,
    payItems: d.payItems.map(function(i){ return { name: i.name, amount: i.calc_add === 'sub' ? -(i.amount||0) : (i.amount||0) }; }),
    totalPay: d.totalPay, taxablePay: d.taxablePay, nontaxablePay: d.nontaxablePay,
    health: d.health, nursingCare: d.nursingCare, pension: d.pension, childSupport: d.childSupport, empIns: d.empIns,
    socialIns: d.socialIns, tax: d.tax,
    dedItems: d.dedItems.map(function(i){ return { name: i.name, amount: i.amount||0 }; }),
    totalDeduction: d.totalDeduction, netPay: d.netPay
  };
}

// ============================================================
// 賞与
// ============================================================
// 令和8年分 賞与に対する源泉徴収税額の算出率の表（国税庁）
//   [率(%), 甲欄 扶養0〜7人の「以上」の金額（千円）, 乙欄の「以上」（千円、該当なしは null）]
//   前月の社会保険料等控除後の給与等の金額で引く。毎年、国税庁の表で確認すること
var BONUS_RATE_TABLE = [
  [0.000,  [0,0,0,0,0,0,0,0], null],
  [2.042,  [82,107,143,181,218,251,284,317], null],
  [4.084,  [94,250,276,300,300,304,343,383], null],
  [6.126,  [260,289,321,354,387,412,438,463], null],
  [8.168,  [309,346,377,405,431,457,483,508], null],
  [10.210, [342,373,400,424,452,479,505,529], 0],
  [12.252, [372,401,426,452,477,503,527,552], null],
  [14.294, [402,430,457,484,509,531,553,578], null],
  [16.336, [433,463,492,517,540,564,589,614], null],
  [18.378, [520,520,525,550,577,604,630,657], null],
  [20.420, [605,621,636,651,666,681,697,708], 224],
  [22.462, [684,705,728,751,774,798,821,845], null],
  [24.504, [715,739,764,788,813,838,862,887], null],
  [26.546, [752,778,804,830,856,881,907,933], null],
  [28.588, [795,821,848,876,903,930,957,985], null],
  [30.630, [854,882,910,938,966,994,1022,1051], 295],
  [32.672, [922,952,983,1013,1044,1074,1104,1135], null],
  [35.735, [1318,1342,1367,1391,1416,1440,1464,1489], null],
  [38.798, [1521,1526,1526,1538,1555,1555,1555,1583], 527],
  [41.861, [2621,2645,2669,2693,2716,2740,2764,2788], null],
  [45.945, [3495,3527,3559,3590,3622,3654,3685,3717], 1118]
];
var BONUS_RATE_TABLE_YEAR = 2026;
function bonusTaxRate(prevNet, dependents, taxType){
  var k = Math.floor((prevNet || 0) / 1000), rate = 0;
  if(taxType === 'otsu'){
    BONUS_RATE_TABLE.forEach(function(r){ if(r[2] !== null && k >= r[2]) rate = r[0]; });
    return rate;
  }
  var d = Math.min(Math.max(parseInt(dependents) || 0, 0), 7);
  BONUS_RATE_TABLE.forEach(function(r){ if(k >= r[1][d]) rate = r[0]; });
  return rate;
}
// 料率（0.01%単位）を保険料額表の行から割り出す
function insRateBp(row){
  var emp = Number(row && row.employee) || 0, std = Number(row && row.standard) || 0;
  return (emp && std) ? Math.round(emp * 2 / std * 10000) : 0;
}
// 賞与1人分の計算
// p = { staff, amount, payDate:'YYYY-MM-DD', prevNet(前月の社会保険料等控除後の給与・無ければ0),
//       ytdHealthStd(同じ年度に支給済みの標準賞与額の合計), tables, taxKou, taxOtsu, overrideTax(数値なら手入力) }
function computeBonusData(p){
  var staff = p.staff, t = p.tables || {}, amount = Math.max(0, Math.floor(Number(p.amount) || 0));
  var py = Number(p.payDate.slice(0,4)), pm = Number(p.payDate.slice(5,7));
  var pensionRow = resolveGradeRow(t.pension, staff.pension_grade_id, staff.pension_grade_no);
  var childRow   = resolveGradeRow(t.childSupport, staff.child_support_grade_id, staff.child_support_grade_no);
  var hGrade     = resolveHealthGradeNo(staff, t.health, t.healthNursing);
  var hRow  = hGrade ? (t.health||[]).find(function(r){ return Number(r.grade) === hGrade; }) : null;
  var hnRow = hGrade ? (t.healthNursing||[]).find(function(r){ return Number(r.grade) === hGrade; }) : null;
  var nursingOn = staff.birthdate ? nursingAppliesForMonth(staff.birthdate, py, pm) : staff.health_table_type === 'health_nursing';

  // 標準賞与額：1,000円未満切り捨て。健康保険は年度（4月〜翌3月）累計573万円、厚生年金は1回150万円が上限
  var stdBonus = Math.floor(amount / 1000) * 1000;
  var healthStd = hRow ? Math.min(stdBonus, Math.max(0, 5730000 - (p.ytdHealthStd || 0))) : 0;
  var pensionStd = pensionRow ? Math.min(stdBonus, 1500000) : 0;
  var hBp = insRateBp(hRow), hnBp = insRateBp(hnRow), csBp = insRateBp(childRow), pBp = insRateBp(pensionRow);
  var hSen = healthStd * hBp / 200, csSen = childRow ? healthStd * csBp / 200 : 0;
  var childSupport = childRow ? roundHalfDownSen(csSen) : 0;
  var health = hRow ? roundHalfDownSen(hSen + csSen) - childSupport : 0;
  // 介護保険料：健康保険＋介護保険（＋子育て支援金）を合算して端数処理し、健康保険分を引いた残り（給与計算ソフトと同じ）
  var nursingCare = (nursingOn && hnRow && hRow) ? Math.max(0, roundHalfDownSen(healthStd * hnBp / 200 + csSen) - roundHalfDownSen(hSen + csSen)) : 0;
  var pension = pensionRow ? roundHalfDownSen(pensionStd * pBp / 200) : 0;
  var empIns = calcEmploymentInsurance(amount, staff.employment_insurance);
  var socialIns = health + nursingCare + pension + childSupport + empIns;
  var taxBase = Math.max(0, amount - socialIns);

  // 所得税
  var taxType = staff.tax_type === 'otsu' ? 'otsu' : 'kou', deps = staff.dependents || 0;
  var prev = Math.max(0, p.prevNet || 0), rate = null, method, tax;
  if(typeof p.overrideTax === 'number' && !isNaN(p.overrideTax)){
    tax = Math.max(0, Math.floor(p.overrideTax)); method = 'manual';
  } else if(prev <= 0 || taxBase > prev * 10){
    // 前月の給与が無い、または賞与が前月給与の10倍超：月額表で計算（賞与の1/6＋前月給与）
    var rows = taxType === 'otsu' ? p.taxOtsu : p.taxKou;
    var t1 = calcTax(Math.floor(taxBase / 6) + prev, rows, taxType, deps), t0 = calcTax(prev, rows, taxType, deps);
    tax = Math.max(0, (t1 - t0) * 6); method = 'monthly';
  } else {
    rate = bonusTaxRate(prev, deps, taxType);
    tax = Math.floor(taxBase * Math.round(rate * 1000) / 100000); method = 'rate'; // 率は0.001%単位の整数で計算（小数の誤差を防ぐ）
  }
  var totalDeduction = socialIns + tax;
  return {
    staff: staff, amount: amount, payDate: p.payDate, stdBonus: stdBonus, healthStd: healthStd, pensionStd: pensionStd,
    health: health, nursingCare: nursingCare, pension: pension, childSupport: childSupport, empIns: empIns,
    socialIns: socialIns, taxBase: taxBase, prevNet: prev, taxType: taxType, dependents: deps,
    taxRate: rate, taxMethod: method, tax: tax, totalDeduction: totalDeduction, netPay: amount - totalDeduction
  };
}
// 賞与を賃金台帳の1列分の形にする
function ledgerFromBonus(b, title){
  return {
    isBonus: true, bonusTitle: title || '賞与', payDate: b.payDate, periodStart: b.payDate, periodEnd: b.payDate,
    workDays: 0, workMins: 0, overtimeMins: 0, holidayMins: 0, nightMins: 0, leaveDays: 0, leaveMins: 0, wages: [],
    grossPay: 0, bonusAmount: b.amount, basicLabel: '基本給', leavePay: 0, commuteTaxFree: 0, commuteTaxable: 0, contributionBonus: 0,
    payItems: [], totalPay: b.amount, taxablePay: b.amount, nontaxablePay: 0,
    health: b.health, nursingCare: b.nursingCare, pension: b.pension, childSupport: b.childSupport, empIns: b.empIns,
    socialIns: b.socialIns, tax: b.tax, dedItems: [], totalDeduction: b.totalDeduction, netPay: b.netPay
  };
}

// 保険料額表の1行から、本人負担額（折半額）を銭単位で求める
// 表の金額は「.5円」を丸めた値のことがあるため、料率（0.01%単位）を割り出して計算し直す
function insHalfSen(row){
  var emp = Number(row.employee) || 0, std = Number(row.standard) || 0;
  if(!std || !emp) return emp * 100;
  var rateBp = Math.round(emp * 2 / std * 10000);     // 料率（0.01%単位）例：10.11% → 1011
  var sen = Math.round(std * rateBp / 200);            // 折半額（銭）
  if(Math.abs(sen - emp * 100) > 50) return emp * 100; // 料率から計算した額が表と合わない時は表の金額
  return sen;
}
// 銭 → 円（50銭以下切り捨て、50銭超切り上げ）
function roundHalfDownSen(sen){
  sen = Math.round(sen);
  var yen = Math.floor(sen / 100);
  if(sen - yen * 100 > 50) yen++;
  return yen;
}

// 社会保険・税金は自動計算するため、明細設定に同名項目があっても金額計算には使わない
var AUTO_CALC_ITEM_NAMES = ['所得税','健康保険料','介護保険料','厚生年金保険','子育て支援金','雇用保険料','雇用保険'];

function _ymIndex(d){ return d.getFullYear()*12 + d.getMonth(); }
function _pad2(n){ return String(n).padStart(2,'0'); }
function monthStartStr(year, month){ return year+'-'+_pad2(month)+'-01'; }
function monthEndStr(year, month){ return year+'-'+_pad2(month)+'-'+_pad2(new Date(year, month, 0).getDate()); }

// 介護保険第2号被保険者の保険料がかかる月か
// 40歳の誕生日の前日が属する月から、65歳の誕生日の前日が属する月の前月まで
function nursingAppliesForMonth(birthdate, year, month){
  if(!birthdate) return false;
  var p = String(birthdate).split('-').map(Number);
  if(p.length < 3 || !p[0]) return false;
  var d40 = new Date(p[0]+40, p[1]-1, p[2]); d40.setDate(d40.getDate()-1);
  var d65 = new Date(p[0]+65, p[1]-1, p[2]); d65.setDate(d65.getDate()-1);
  var cur = year*12 + (month-1);
  return _ymIndex(d40) <= cur && cur < _ymIndex(d65);
}

// 等級行を探す：ID一致 → 保存済み等級番号 → 既定ID形式（p13 / h19 / hn19 / cs5）から等級番号
var GRADE_ID_RE = /^(p|h|hn|cs)(\d+)$/;
function resolveGradeRow(table, gradeId, gradeNo){
  if(!table || !table.length) return null;
  if(gradeId){
    var byId = table.find(function(r){ return r.id === gradeId; });
    if(byId) return byId;
  }
  var no = parseInt(gradeNo);
  if(!no && gradeId){ var m = GRADE_ID_RE.exec(gradeId); if(m) no = parseInt(m[2]); }
  if(no) return table.find(function(r){ return Number(r.grade) === no; }) || null;
  return null;
}

// 健康保険の等級番号（介護あり・なし どちらの表のIDでも解決）
function resolveHealthGradeNo(staff, healthTable, healthNursingTable){
  var id = staff.health_grade_id;
  if(id){
    var r = (healthTable||[]).find(function(x){ return x.id === id; }) ||
            (healthNursingTable||[]).find(function(x){ return x.id === id; });
    if(r) return Number(r.grade);
  }
  if(staff.health_grade_no) return parseInt(staff.health_grade_no);
  if(id){ var m = GRADE_ID_RE.exec(id); if(m) return parseInt(m[2]); }
  return null;
}

// その月に在籍していたか（月の途中で退職した人も含める）
function isEmployedInMonth(s, year, month){
  var start = monthStartStr(year, month), end = monthEndStr(year, month);
  if(s.hire_date && s.hire_date > end) return false;
  if(s.is_active) return true;
  if(s.retire_date && s.retire_date >= start) return true;
  return false;
}

// 月次入力の勤務時間（分）。未入力は null
// 新形式: work_minutes（分）／旧形式: work_hours（小数=時間、整数は300以下なら時間・超えれば分）
function getMonthlyWorkMinutes(md){
  if(!md) return null;
  if(md.work_minutes !== null && md.work_minutes !== undefined && md.work_minutes !== '') return Math.round(Number(md.work_minutes)) || 0;
  var v = md.work_hours;
  if(v === null || v === undefined || v === '') return null;
  v = Number(v);
  if(isNaN(v)) return null;
  if(!Number.isInteger(v)) return Math.round(v*60);
  return v <= 300 ? v*60 : v;
}

// 有休残（asOf 時点）。付与日から2年で時効消滅、使用は古い付与分から消化
function _addYears(dateStr, n){
  var p = dateStr.split('-').map(Number);
  var d = new Date(p[0]+n, p[1]-1, p[2]);
  return d.getFullYear()+'-'+_pad2(d.getMonth()+1)+'-'+_pad2(d.getDate());
}
function calcLeaveBalance(leaves, asOf){
  var ev = (leaves||[]).filter(function(l){ return l.date && l.date <= asOf && (l.type==='grant' || l.type==='use'); })
    .slice().sort(function(a,b){
      if(a.date !== b.date) return a.date < b.date ? -1 : 1;
      return a.type === 'grant' ? -1 : 1; // 同日は付与を先に
    });
  var grants = [], granted = 0, used = 0, deficit = 0;
  ev.forEach(function(l){
    var days = parseFloat(l.days) || 0;
    if(l.type === 'grant'){
      granted += days;
      grants.push({ remaining: days, expires: _addYears(l.date, 2) });
    } else {
      used += days;
      var need = days;
      grants.forEach(function(g){
        if(need <= 0 || g.expires <= l.date || g.remaining <= 0) return;
        var take = Math.min(g.remaining, need); g.remaining -= take; need -= take;
      });
      deficit += need;
    }
  });
  var remaining = 0, expired = 0;
  grants.forEach(function(g){ if(g.expires <= asOf) expired += g.remaining; else remaining += g.remaining; });
  remaining -= deficit;
  var r = function(x){ return Math.round(x*100)/100; };
  return { granted: r(granted), used: r(used), expired: r(expired), remaining: r(remaining) };
}

// ------------------------------------------------------------
// 給与明細の全金額を計算
// p = { staff, records(当月・本人分), year, month, monthlyData, leaves(本人の全有休記録),
//       settings, tables:{pension,health,healthNursing,childSupport}, taxKou, taxOtsu }
// ------------------------------------------------------------
function computePayslipData(p){
  var staff = p.staff, year = p.year, month = p.month;
  var t = p.tables || {};
  var md = p.monthlyData || {};
  var settings = p.settings || {};
  var isHourly = staff.type === 'hourly';

  // ---- 社会保険 ----
  var pensionRow = resolveGradeRow(t.pension, staff.pension_grade_id, staff.pension_grade_no);
  var childRow   = resolveGradeRow(t.childSupport, staff.child_support_grade_id, staff.child_support_grade_no);
  var hGrade     = resolveHealthGradeNo(staff, t.health, t.healthNursing);
  var hRow  = hGrade ? (t.health||[]).find(function(r){ return Number(r.grade) === hGrade; }) : null;
  var hnRow = hGrade ? (t.healthNursing||[]).find(function(r){ return Number(r.grade) === hGrade; }) : null;
  var nursingOn = staff.birthdate ? nursingAppliesForMonth(staff.birthdate, year, month)
                                  : staff.health_table_type === 'health_nursing';
  // 本人負担額は料率から1銭単位で出し、50銭以下切り捨て・50銭超切り上げ
  // 健康保険料と子ども・子育て支援金は合算してから端数処理（給与計算ソフトと同じ）
  var hSen = hRow ? insHalfSen(hRow) : 0, hnSen = hnRow ? insHalfSen(hnRow) : 0;
  var csSen = childRow ? insHalfSen(childRow) : 0, pSen = pensionRow ? insHalfSen(pensionRow) : 0;
  var pension = roundHalfDownSen(pSen);
  var childSupport = childRow ? roundHalfDownSen(csSen) : 0;
  var health = hRow ? roundHalfDownSen(hSen + csSen) - childSupport : 0;
  var nursingCare = (nursingOn && hnRow && hRow) ? Math.max(0, roundHalfDownSen(hnSen - hSen)) : 0;

  // ---- 勤務日数・時間 ----
  var totalMins = 0, dayRows = [], workDates = {}, wageMins = 0; // wageMins = Σ(分×その日の時給)
  (p.records||[]).slice().sort(function(a,b){ return a.date < b.date ? -1 : 1; }).forEach(function(r){
    var out = r.clock_out_actual || r.clock_out_calc;
    var lb = r.lunch_break !== undefined ? r.lunch_break : staff.lunch_break;
    var ls = r.lunch_start || staff.lunch_start, le = r.lunch_end || staff.lunch_end;
    var mins = out ? calcWorkMinutes(r.clock_in_calc, out, lb, ls, le) : 0;
    totalMins += mins;
    if(r.clock_in_actual) workDates[r.date] = true;
    var w = isHourly ? wageAt(staff, r.date) : 0;
    wageMins += mins * w;
    dayRows.push({ record: r, mins: mins, wage: w, daily: isHourly ? Math.ceil(mins * w / 60) : 0 });
  });
  var workDays = Object.keys(workDates).length;
  var monthEnd = monthEndStr(year, month);
  // 時給：日ごとの時給×時間の合計（月の途中で時給が変わっても正しく計算）／月給：その月に適用される月給
  var grossPay = isHourly ? Math.ceil(wageMins / 60) : salaryAt(staff, monthEnd); // 1円未満は切り上げ
  var wageUsed = isHourly ? wageAt(staff, monthEnd) : 0;

  // ---- 月次入力 ----
  if(md.work_days !== null && md.work_days !== undefined && md.work_days !== '') workDays = parseInt(md.work_days) || 0;
  var clockedMins = totalMins; // 打刻から計算した合計（月次入力で上書きする前）
  var manualMins = isHourly ? getMonthlyWorkMinutes(md) : null;
  if(manualMins !== null){
    totalMins = manualMins;
    // 月次入力の時間数は、その月末時点の時給で計算
    grossPay = Math.ceil(totalMins * wageUsed / 60); // 1円未満は切り上げ
  }
  // 有休時間は勤務時間・基本給に加算しない（含み済み）

  // ---- 有休 ----
  var ym = year+'-'+_pad2(month);
  var leaves = p.leaves || [];
  var monthUsed = leaves.filter(function(l){ return l.type==='use' && l.date && l.date.indexOf(ym)===0; })
    .reduce(function(s,l){ return s + (parseFloat(l.days)||0); }, 0);
  var leaveInfo = calcLeaveBalance(leaves, monthEndStr(year, month));

  // ---- 有休手当（時給スタッフ）：有休の時間 × その日の時給、1円未満切り上げ ----
  // 月次入力で時間数を入れている場合は、その時間に有休を含める扱い（二重払いを防ぐ）
  var _lvs = monthLeaveSummary(staff, leaves.map(function(l){ return l.staff_id ? l : Object.assign({}, l, { staff_id: staff.id }); }), year, month);
  var leaveMins = isHourly ? _lvs.mins : 0;
  // 時給スタッフが有休を取った月は、月次入力の時間数とは別に必ず有休手当を付ける
  var leaveAuto = isHourly && (_lvs.days > 0 || leaveMins > 0);
  // 有休手当：平均賃金（p.leaveAvg.daily）× 有休日数。平均賃金が出せない時（直前3か月の賃金が無い等）は 時間×時給
  var leaveAvg = (p.leaveAvg && p.leaveAvg.daily > 0) ? p.leaveAvg : null;
  var leavePay = !leaveAuto ? 0 : (leaveAvg ? leavePayByAverage(leaveAvg.daily, _lvs.days) : _lvs.pay);

  // ---- 通勤費 ----
  var psType = staff.payslip_type || staff.type || 'hourly';
  var isOfficer = (psType === 'officer' || staff.type === 'officer');
  var commute = isOfficer ? calcOfficerCommuteFixed(staff)
    : (staff.commute_daily_amount ? calcCommuteAllowance(staff.commute_daily_amount, workDays, staff.commute_distance||0)
                                  : {total:0, taxFree:0, taxable:0});

  // ---- 明細設定の追加項目 ----
  var typeKey = psType==='officer' ? 'pay_items_officer' : psType==='employee' ? 'pay_items_employee' : 'pay_items_hourly';
  var varItems = md.variable_items || [];
  // 時給スタッフで当月の勤務が無い場合、固定項目（食事手当など）はかけない（月次入力した項目のみ）
  var noWork = isHourly && workDays === 0 && totalMins === 0;
  var items = (settings[typeKey] || settings.pay_items || []).filter(function(i){
    return AUTO_CALC_ITEM_NAMES.indexOf(i.name) === -1;
  }).map(function(i){
    var mi = varItems.find(function(x){ return x.name === i.name; });
    if (mi) return Object.assign({}, i, { amount: mi.amount });
    return noWork ? null : Object.assign({}, i);
  }).filter(Boolean);
  var payItems = [], dedItems = [], attItems = [], otherItems = [];
  items.forEach(function(i){
    var c = i.category || 'pay';
    if(c === 'deduction') dedItems.push(i);
    else if(c === 'attendance') attItems.push(i);
    else if(c === 'other') otherItems.push(i);
    else payItems.push(i);
  });
  var extraTotalPay = 0, extraTaxable = 0, nontaxableExtra = 0;
  payItems.forEach(function(i){
    var a = i.amount || 0;
    if(i.calc_add === 'sub'){ extraTotalPay -= a; extraTaxable -= a; }
    else {
      extraTotalPay += a;
      if(i.tax_type === 'nontaxable') nontaxableExtra += a; else extraTaxable += a;
    }
  });
  var extraDeduction = dedItems.reduce(function(s,i){ return s + (i.amount||0); }, 0);
  var contributionBonus = staff.contribution_bonus ? 1000 : 0;

  // ---- 雇用保険・所得税 ----
  var empInsBase = grossPay + leavePay + extraTotalPay + contributionBonus + commute.taxFree + commute.taxable;
  var empIns = calcEmploymentInsurance(empInsBase, staff.employment_insurance);
  var socialIns = pension + health + nursingCare + childSupport + empIns;
  var taxableIncome = grossPay + leavePay + commute.taxable + extraTaxable + contributionBonus - socialIns;
  var taxRows = staff.tax_type === 'otsu' ? p.taxOtsu : p.taxKou;
  var tax = calcTax(Math.max(0, taxableIncome), taxRows, staff.tax_type || 'kou', staff.dependents || 0);

  var totalPay = grossPay + leavePay + commute.taxFree + commute.taxable + extraTotalPay + contributionBonus;
  var totalDeduction = tax + socialIns + extraDeduction;

  return {
    staff: staff, year: year, month: month, psType: psType, isOfficer: isOfficer,
    workDays: workDays, totalMins: totalMins, clockedMins: clockedMins, wageUsed: wageUsed, manualMins: manualMins, dayRows: dayRows,
    grossPay: grossPay, commute: commute, contributionBonus: contributionBonus,
    payItems: payItems, dedItems: dedItems, attItems: attItems, otherItems: otherItems,
    extraTotalPay: extraTotalPay, extraDeduction: extraDeduction,
    pension: pension, health: health, nursingCare: nursingCare, childSupport: childSupport, empIns: empIns,
    socialIns: socialIns, tax: tax, taxableIncome: taxableIncome,
    leavePay: leavePay, leaveMins: leaveMins, leaveAuto: leaveAuto, leaveAvg: leaveAvg, leaveDays: _lvs.days,
    taxablePay: grossPay + leavePay + commute.taxable + extraTaxable + contributionBonus,
    nontaxablePay: commute.taxFree + nontaxableExtra,
    totalPay: totalPay, totalDeduction: totalDeduction, netPay: totalPay - totalDeduction,
    monthUsed: monthUsed, leaveBalance: leaveInfo.remaining, leaveInfo: leaveInfo,
    note: md.note || staff.payslip_note || ''
  };
}

if (typeof module !== 'undefined') {
  module.exports = { nursingAppliesForMonth: nursingAppliesForMonth, resolveGradeRow: resolveGradeRow,
    resolveHealthGradeNo: resolveHealthGradeNo, isEmployedInMonth: isEmployedInMonth,
    getMonthlyWorkMinutes: getMonthlyWorkMinutes, calcLeaveBalance: calcLeaveBalance,
    computePayslipData: computePayslipData, monthEndStr: monthEndStr,
    leaveGrantDates: leaveGrantDates, leaveGrantDaysFor: leaveGrantDaysFor, evaluateLeaveGrant: evaluateLeaveGrant, addMonthsStr: addMonthsStr,
    ledgerFromPayslip: ledgerFromPayslip, computeBonusData: computeBonusData, bonusTaxRate: bonusTaxRate, ledgerFromBonus: ledgerFromBonus,
    calcAverageDailyWage: calcAverageDailyWage, leavePayByAverage: leavePayByAverage, monthLeaveSummary: monthLeaveSummary,
    wageAt: wageAt, salaryAt: salaryAt, payValueAt: payValueAt, insHalfSen: insHalfSen, roundHalfDownSen: roundHalfDownSen };
}
