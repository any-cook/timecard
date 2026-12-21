var pinInput='';
// ============================================================
// ログイン（Firebase Authentication：メール/パスワード）
// 認証がFirebase側で未設定の間だけ、暗証番号で入れる
// ============================================================
var _adminEntered=false;
function initAuth(){
  document.getElementById('pinScreen').style.display='flex';
  document.getElementById('adminContent').style.display='none';
  var auth=getFirebaseAuth();
  if(!auth){ showPinFallback(); return; }
  document.getElementById('loginCard').style.display='block';
  auth.onAuthStateChanged(function(user){
    if(user && !user.isAnonymous){ enterAdmin(user.email||''); }
  });
}
function showPinFallback(msg){
  document.getElementById('loginCard').style.display='none';
  document.getElementById('pinCard').style.display='block';
  document.getElementById('loginSubtitle').textContent=msg||'管理者PINコードを入力してください';
  updatePinDisplay();
}
async function doLogin(){
  var email=document.getElementById('loginEmail').value.trim(),pw=document.getElementById('loginPassword').value;
  var err=document.getElementById('loginError');err.style.display='none';
  if(!email||!pw){err.textContent='メールアドレスとパスワードを入力してください';err.style.display='block';return;}
  var btn=document.getElementById('btnLogin');btn.disabled=true;btn.textContent='ログイン中...';
  try{
    await getFirebaseAuth().signInWithEmailAndPassword(email,pw);
  }catch(e){
    var code=e.code||'';
    var wrongCred=['auth/wrong-password','auth/user-not-found','auth/invalid-credential','auth/invalid-login-credentials','auth/invalid-email','auth/too-many-requests','auth/user-disabled'];
    if(wrongCred.indexOf(code)===-1){
      showPinFallback('ログイン認証が未設定のため、暗証番号で入ります');
    } else {
      err.textContent=(code==='auth/too-many-requests')?'試行回数が多すぎます。しばらく待ってから再度お試しください':'メールアドレスまたはパスワードが違います';
      err.style.display='block';
    }
  }finally{btn.disabled=false;btn.textContent='ログイン';}
}
async function doLogout(){
  var auth=getFirebaseAuth();
  if(auth){ try{ await auth.signOut(); }catch(e){} }
  location.reload();
}
function enterAdmin(email){
  if(_adminEntered) return; _adminEntered=true;
  document.getElementById('pinScreen').style.display='none';
  document.getElementById('adminContent').style.display='block';
  var lbl=document.getElementById('loginUserLabel'); if(lbl) lbl.textContent=email;
  var lo=document.getElementById('btnLogout'); if(lo) lo.style.display=email?'inline-flex':'none';
  var warn=document.getElementById('securityWarning'); if(warn) warn.style.display=email?'none':'block';
  // 打刻画面用の公開名簿を最新化
  DB.syncStaffPublic().catch(function(e){ console.warn('staff_public sync failed:', e); });
  initAdminTabs();
}
function initPin(){ initAuth(); }
function pinPress(v){if(pinInput.length>=4)return;pinInput+=v;updatePinDisplay();if(pinInput.length===4)setTimeout(checkPin,200);}
function pinDelete(){pinInput=pinInput.slice(0,-1);updatePinDisplay();}
function updatePinDisplay(){document.querySelectorAll('.pin-dot').forEach(function(d,i){d.classList.toggle('filled',i<pinInput.length);});}
function checkPin(){
  if(pinInput===ADMIN_PIN){enterAdmin('');}
  else{document.getElementById('pinError').style.display='block';pinInput='';updatePinDisplay();setTimeout(function(){document.getElementById('pinError').style.display='none';},2000);}
}
function initAdminTabs(){switchTab('staff');}
function switchTab(tab){
  document.querySelectorAll('.tab-btn').forEach(function(b){b.classList.toggle('active',b.dataset.tab===tab);if(b.dataset.tab===tab&&b.scrollIntoView)b.scrollIntoView({block:'nearest',inline:'center'});});
  document.querySelectorAll('.tab-panel').forEach(function(p){p.classList.toggle('active',p.id==='tab-'+tab);});
  ({staff:loadStaffTab,attendance:loadAttendanceTab,special:loadSpecialTab,payroll:loadPayrollTab,tax:loadTaxTab,leave:loadLeaveTab,today:loadTodayTab,monthly:loadMonthlyTab,payslip_setting:loadPayslipSettingTab})[tab]();
}
function toggleCollapsible(id){var b=document.getElementById(id),a=document.getElementById(id+'Arrow');if(!b)return;var o=b.classList.contains('open');b.classList.toggle('open',!o);if(a)a.classList.toggle('open',!o);}
function openCollapsible(id){var b=document.getElementById(id),a=document.getElementById(id+'Arrow');if(b)b.classList.add('open');if(a)a.classList.add('open');}

function calcAge(bd){if(!bd)return null;var t=new Date(),b=new Date(bd),a=t.getFullYear()-b.getFullYear(),m=t.getMonth()-b.getMonth();if(m<0||(m===0&&t.getDate()<b.getDate()))a--;return a;}
function isNursingCare(bd){var a=calcAge(bd);return a!==null&&a>=40&&a<=64;}
function getHealthTableType(s){return s.social_insurance&&isNursingCare(s.birthdate)?'health_nursing':'health';}

var editingStaff=null,_pensionTable=[],_healthTable=[],_healthNursingTable=[],_childSupportTable=[];

// スタッフ種別ラベル
function staffTypeLabel(type) {
  if (type === 'officer')  return '役員';
  if (type === 'employee') return '社員';
  if (type === 'contract') return '委託';
  if (type === 'senzoku')  return '専従者';
  return 'パート・時給';
}

// 社員の有給時間を一括更新
async function updateEmployeePaidLeaveHours(){
  if(!confirmAction('社員全員の有給1日の時間数を6時間に変更しますか？')) return;
  var staff = await DB.getStaff();
  var employees = staff.filter(function(s){ return s.type==='employee' && s.is_active; });
  var updated = 0;
  for(var i=0;i<employees.length;i++){
    var s = employees[i];
    if(s.paid_leave_hours !== 6){
      await DB.saveStaff(Object.assign({}, s, { paid_leave_hours: 6 }));
      updated++;
    }
  }
  showToast('社員' + updated + '名の有給時間を6時間に更新しました');
  loadStaffTab();
}

async function loadStaffTab(){
  var res=await Promise.all([DB.getInsuranceTable('pension'),DB.getInsuranceTable('health'),DB.getInsuranceTable('health_nursing'),DB.getInsuranceTable('child_support')]);
  _pensionTable=res[0];_healthTable=res[1];_healthNursingTable=res[2];_childSupportTable=res[3];
  // 雇用保険料率キャッシュを初期化
  DB.getEmpInsRates().then(function(rows){ if(rows.length) window._empInsRatesCache=rows; }).catch(function(){});
  var staff=await DB.getStaff(),tbody=document.getElementById('staffTableBody');tbody.innerHTML='';
  if(!staff.length){tbody.innerHTML='<tr><td colspan="9" class="empty-cell">スタッフが登録されていません</td></tr>';return;}
  // 登録番号順にソート（数値として比較、未設定は末尾）
  staff.sort(function(a,b){
    var na=parseInt(a.staff_number||9999),nb=parseInt(b.staff_number||9999);
    if(na!==nb)return na-nb;
    return (a.staff_number||'').localeCompare(b.staff_number||'');
  });
  staff.forEach(function(s){
    var age=calcAge(s.birthdate),ageStr=age!==null?age+'歳':'-';
    var nursing=s.birthdate?(isNursingCare(s.birthdate)?'<span class="badge" style="background:#fef3c7;color:#92400e;border:1px solid #d97706;">介護2号</span>':'<span class="badge badge-inactive">非該当</span>'):'-';
    var emp=s.employment_insurance?'<span class="badge badge-active">加入</span>':'<span class="badge badge-inactive">未加入</span>';
    var tr=document.createElement('tr');if(!s.is_active)tr.classList.add('inactive-row');
    var hireDateStr=s.hire_date?formatDateJP(s.hire_date):'-';
    var lunchMark = s.lunch_break ? ' 🍱' : '';
    tr.innerHTML='<td style="font-size:1rem;font-weight:700;color:var(--accent);">'+(s.staff_number||'-')+'</td>'+
      '<td>'+s.name+lunchMark+'</td><td><span class="badge badge-type">'+staffTypeLabel(s.type)+'</span></td>'+
      '<td>'+payCellHtml(s)+'</td>'+
      '<td>'+hireDateStr+'</td><td>'+ageStr+'</td><td>'+nursing+'</td><td>'+emp+'</td>'+
      '<td><span class="badge '+(s.is_active===true||s.is_active===1?'badge-active':'badge-inactive')+'" style="white-space:nowrap;min-width:48px;display:inline-block;text-align:center;">'+(s.is_active===true||s.is_active===1?'在籍':'退職')+'</span>'+((!s.is_active&&s.retire_date)?'<br><span style="font-size:.65rem;color:var(--text-muted);">'+s.retire_date+'</span>':'')+'</td>'+
      '<td><button class="btn-sm btn-edit" onclick="openStaffModal(\''+s.id+'\')">✏️ 編集</button> '+
      '<button class="btn-sm btn-toggle" onclick="toggleStaffActive(\''+s.id+'\','+(!s.is_active)+')">'+(s.is_active?'退職処理':'在籍に戻す')+'</button></td>';
    tbody.appendChild(tr);
  });
}

// スタッフ一覧の時給・月給欄（今日時点の金額。先の日付で変更予定があれば併記）
function payCellHtml(s){
  var field = s.type==='hourly' ? 'wage' : 'monthly_salary', unit = s.type==='hourly' ? '/時' : '/月';
  var today = todayStr(), html = formatCurrency(payValueAt(s, field, today)) + unit;
  var future = (s.pay_history||[]).filter(function(e){ return e[field]!=null && e.from > today; })
    .sort(function(a,b){ return a.from < b.from ? -1 : 1; })[0];
  if(future) html += '<br><span style="font-size:.68rem;color:#2563eb;">→ '+formatCurrency(future[field])+'（'+future.from.slice(5).replace('-','/')+'〜）</span>';
  return html;
}

// スタッフ編集画面：時給・月給の履歴表示
var _editingPayHistory = null;
function renderPayHistory(){
  var box = document.getElementById('staffPayHistory');
  var sec = document.getElementById('staffPayHistorySection');
  if(!box || !sec) return;
  var h = (_editingPayHistory||[]).slice().sort(function(a,b){ return a.from < b.from ? 1 : -1; });
  if(!h.length){ sec.style.display='none'; return; }
  sec.style.display='block';
  box.innerHTML = h.map(function(e){
    var label = e.wage!=null ? '時給 '+formatCurrency(e.wage) : '月給 '+formatCurrency(e.monthly_salary);
    var idx = (_editingPayHistory||[]).indexOf(e);
    var isBase = e.from <= '2000-01-01', editing = (_payHistoryEditIdx === idx);
    var ymLabel = isBase ? '登録時から' : Number(e.from.slice(0,4))+'年'+Number(e.from.slice(5,7))+'月の勤務分から';
    var from = (editing && !isBase)
      ? '<span style="min-width:170px;display:flex;align-items:center;gap:4px;"><input type="month" value="'+e.from.slice(0,7)+'" onchange="changePayHistoryMonth('+idx+',this.value)" style="padding:4px 6px;font-size:.8rem;width:140px;">の勤務分から</span>'
      : '<span style="min-width:170px;">'+ymLabel+'</span>';
    var btns = editing
      ? '<button type="button" class="btn-sm btn-delete" onclick="removePayHistory('+idx+')">削除</button>'+
        '<button type="button" class="btn-sm btn-secondary" onclick="editPayHistory(null)">完了</button>'
      : '<button type="button" class="btn-sm btn-edit" onclick="editPayHistory('+idx+')">修正</button>';
    return '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:5px 0;border-bottom:1px dashed var(--border);">'+
      from+'<strong>'+label+'</strong>'+
      '<span style="margin-left:auto;display:flex;gap:6px;">'+btns+'</span></div>';
  }).join('');
}
var _payHistoryEditIdx = null;
function editPayHistory(idx){ _payHistoryEditIdx = idx; renderPayHistory(); }
function changePayHistoryMonth(idx, ym){
  if(!_editingPayHistory || !_editingPayHistory[idx] || !ym) return;
  _editingPayHistory[idx].from = ym + '-01';
  renderPayHistory();
  showToast('保存すると変更されます');
}
// 月の前半（給与計算の時期）は前月の勤務分、後半は今月の勤務分を初期値に
function defaultPayEffectiveMonth(){
  var t = new Date(), y = t.getFullYear(), m = t.getMonth()+1;
  if(t.getDate() <= 15){ m--; if(m===0){ m=12; y--; } }
  return y+'-'+String(m).padStart(2,'0');
}
function updatePayEffectiveHint(){
  var v = document.getElementById('staffPayEffective').value, el = document.getElementById('staffPayEffectiveHint');
  if(!el) return;
  if(!v){ el.textContent=''; return; }
  var p = v.split('-').map(Number), py = p[1]===12 ? p[0]+1 : p[0], pm = p[1]===12 ? 1 : p[1]+1;
  el.textContent = '→ '+p[0]+'年'+p[1]+'月の勤務分（'+py+'年'+pm+'月支給の給与）から新しい金額で計算します';
}
function removePayHistory(idx){
  if(!_editingPayHistory || !_editingPayHistory[idx]) return;
  if(!confirmAction('この履歴を削除しますか？（保存するまで確定しません）')) return;
  _editingPayHistory.splice(idx,1);
  _payHistoryEditIdx = null;
  renderPayHistory();
}
// 時給・月給の変更を履歴に記録
function applyPayChange(hist, field, oldVal, newVal, from){
  hist = (hist||[]).slice();
  if(Number(oldVal) === Number(newVal)) return hist;
  // 初めての変更なら、これまでの金額を「登録時から」として残す
  if(!hist.some(function(e){ return e[field]!=null; }) && oldVal)
    hist.push(Object.fromEntries([['from','2000-01-01'],[field,Number(oldVal)]]));
  hist = hist.filter(function(e){ return !(e[field]!=null && e.from === from); });
  hist.push(Object.fromEntries([['from',from],[field,Number(newVal)]]));
  return hist;
}

async function toggleStaffActive(id,newState){
  var staff=await DB.getStaff(),s=staff.find(function(x){return x.id===id;});
  if(!s)return;
  // 在籍に戻す場合はそのまま処理
  if(newState){
    if(!confirmAction(s.name+' さんを在籍に戻します。よろしいですか？'))return;
    s.is_active=true;
    await DB.saveStaff(s);
    showToast('在籍に戻しました');
    loadStaffTab();
    return;
  }
  // 退職処理はモーダルを表示
  document.getElementById('retireStaffId').value=id;
  document.getElementById('retireStaffName').textContent='👤 '+s.name+' さんの退職処理';
  document.getElementById('retireDate').value='';
  document.getElementById('retireReason').value='';
  openModal('retireModal');
}

async function confirmRetire(){
  var id     = document.getElementById('retireStaffId').value;
  var date   = document.getElementById('retireDate').value;
  var reason = document.getElementById('retireReason').value.trim();
  if(!date){
    showToast('退職日を入力してください','error');
    document.getElementById('retireDate').focus();
    return;
  }
  var staff=await DB.getStaff(),s=staff.find(function(x){return x.id===id;});
  if(!s)return;
  s.is_active     = false;
  s.retire_date   = date;
  s.retire_reason = reason;
  await DB.saveStaff(s);
  closeModal('retireModal');
  showToast(s.name+' さんの退職処理が完了しました（退職日：'+date+'）');
  loadStaffTab();
}

async function openStaffModal(id){
  editingStaff=null;
  document.getElementById('staffGender').value='';
  _editingPayHistory=null;
  _payHistoryEditIdx=null;
  document.getElementById('staffPayEffectiveSection').style.display='none';
  document.getElementById('staffPayHistorySection').style.display='none';
  document.getElementById('staffModalTitle').textContent=id?'スタッフ編集':'スタッフ追加';
  document.getElementById('staffForm').reset();
  document.getElementById('staffWageSection').style.display='block';
  document.getElementById('staffSalarySection').style.display='none';
  document.getElementById('socialInsuranceFields').style.display='none';
  document.getElementById('employmentInsuranceFields').style.display='none';
  document.getElementById('nursingCareStatus').textContent='生年月日を入力すると自動判定';
  document.getElementById('nursingCareStatus').style.background='#f1f5f9';
  document.getElementById('commuteTaxFreeInfo').style.display='none';
  await buildGradeSelects('health');
  if(id){
    var staff=await DB.getStaff();editingStaff=staff.find(function(s){return s.id===id;});
    if(editingStaff){
      document.getElementById('staffNumber').value=editingStaff.staff_number||'';
      document.getElementById('staffPayslipType').value=editingStaff.payslip_type||editingStaff.type||'hourly';
      document.getElementById('staffCommuteFixed').value=editingStaff.commute_fixed||0;
      document.getElementById('staffPensionNumber').value=editingStaff.pension_number||'';
      document.getElementById('staffHealthInsNumber').value=editingStaff.health_ins_number||'';
      document.getElementById('staffEmpInsNumber').value=editingStaff.emp_ins_number||'';
      // 退職情報
      if(editingStaff.retire_date){
        document.getElementById('staffRetireDate').value=editingStaff.retire_date;
        document.getElementById('staffRetireReason').value=editingStaff.retire_reason||'';
        document.getElementById('retireInfoSection').style.display='block';
      } else {
        document.getElementById('staffRetireDate').value='';
        document.getElementById('staffRetireReason').value='';
        document.getElementById('retireInfoSection').style.display='none';
      }
      toggleOfficerCommute();
      // 家族構成
      document.getElementById('familySpouse').value      = editingStaff.family_spouse||'none';
      document.getElementById('familyOver16').value      = editingStaff.family_over16||0;
      document.getElementById('familyUnder16').value     = editingStaff.family_under16||0;
      document.getElementById('familyDisabled').value    = editingStaff.family_disabled||0;
      document.getElementById('familyCohabDisabled').value = editingStaff.family_cohab_disabled||0;
      document.getElementById('selfDisabled').checked      = editingStaff.self_disabled||false;
      document.getElementById('selfWidow').checked         = editingStaff.self_widow||false;
      document.getElementById('selfSingleParent').checked  = editingStaff.self_single_parent||false;
      document.getElementById('selfStudent').checked       = editingStaff.self_student||false;
      calcDependents();
      document.getElementById('staffPayslipNote').value=editingStaff.payslip_note||'';
      var defaultLeaveHours = editingStaff.type==='employee' ? 6 : 7.5;
      document.getElementById('staffPaidLeaveHours').value=editingStaff.paid_leave_hours||defaultLeaveHours;
      document.getElementById('staffContributionBonus').checked=editingStaff.contribution_bonus||false;
      document.getElementById('staffName').value=editingStaff.name;
      document.getElementById('staffBirthdate').value=editingStaff.birthdate||'';
      document.getElementById('staffGender').value=editingStaff.gender||'';
      document.getElementById('staffLunchBreak').checked=editingStaff.lunch_break||false;
      document.getElementById('staffLunchStart').value=editingStaff.lunch_start||'12:00';
      document.getElementById('staffLunchEnd').value=editingStaff.lunch_end||'13:00';
      if(editingStaff.lunch_break)document.getElementById('lunchBreakFields').style.display='block';
      document.getElementById('staffHireDate').value=editingStaff.hire_date||'';
      document.getElementById('staffType').value=editingStaff.type;
      // 時給・月給は「最新の登録値」を表示（履歴があれば最も新しい金額）
      var _latest=function(f){var h=(editingStaff.pay_history||[]).filter(function(e){return e[f]!=null;}).sort(function(a,b){return a.from<b.from?-1:1;});return h.length?h[h.length-1][f]:editingStaff[f];};
      document.getElementById('staffWage').value=_latest('wage')||'';
      document.getElementById('staffSalary').value=_latest('monthly_salary')||'';
      editingStaff._origWage=_latest('wage')||0; editingStaff._origSalary=_latest('monthly_salary')||0;
      _editingPayHistory=(editingStaff.pay_history||[]).slice();
      document.getElementById('staffPayEffective').value=defaultPayEffectiveMonth();
      updatePayEffectiveHint();
      document.getElementById('staffPayEffectiveSection').style.display='block';
      renderPayHistory();
      document.getElementById('staffActive').checked=editingStaff.is_active;
      document.getElementById('staffTaxType').value=editingStaff.tax_type||'kou';
      document.getElementById('staffLunchBreak').checked=editingStaff.lunch_break||false;
      document.getElementById('staffDependents').value=editingStaff.dependents||0;
      document.getElementById('staffAddress').value=editingStaff.address||'';
      document.getElementById('staffPhone').value=editingStaff.phone||'';
      document.getElementById('staffEmergencyPhone').value=editingStaff.emergency_phone||'';
      document.getElementById('staffEmergencyName').value=editingStaff.emergency_name||'';
      document.getElementById('staffEmail').value=editingStaff.email||'';
      document.getElementById('staffCommuteDistance').value=editingStaff.commute_distance||'';
      document.getElementById('staffCommuteDailyAmount').value=editingStaff.commute_daily_amount||'';
      document.getElementById('staffSocialInsurance').checked=editingStaff.social_insurance||false;
      document.getElementById('staffEmploymentInsurance').checked=editingStaff.employment_insurance||false;
      document.getElementById('staffEmploymentInsuranceDate').value=editingStaff.employment_insurance_date||'';
      document.getElementById('staffWorkersComp').checked=editingStaff.workers_comp||false;
      if(editingStaff.birthdate)updateNursingCareStatus();
      if(editingStaff.commute_distance)updateCommuteTaxFree();
      if(editingStaff.social_insurance){
        document.getElementById('socialInsuranceFields').style.display='block';
        await buildGradeSelects(getHealthTableType(editingStaff));
        var _pr=resolveGradeRow(_pensionTable,editingStaff.pension_grade_id,editingStaff.pension_grade_no);
        var _cr=resolveGradeRow(_childSupportTable,editingStaff.child_support_grade_id,editingStaff.child_support_grade_no);
        var _hg=resolveHealthGradeNo(editingStaff,_healthTable,_healthNursingTable);
        _selectGradeNo(document.getElementById('staffPensionGrade'),_pr?Number(_pr.grade):null);
        _selectGradeNo(document.getElementById('staffHealthGrade'),_hg);
        _selectGradeNo(document.getElementById('staffChildSupportGrade'),_cr?Number(_cr.grade):null);
        updateInsurancePreview();
      }
      if(editingStaff.employment_insurance)document.getElementById('employmentInsuranceFields').style.display='block';
      updateStaffTypeFields();
    }
  }
  openModal('staffModal');
}

function _selectedGradeNo(sel){var o=sel&&sel.options[sel.selectedIndex];return o&&o.dataset&&o.dataset.grade?parseInt(o.dataset.grade):null;}
function _selectGradeNo(sel,no){if(!sel||!no)return;for(var i=0;i<sel.options.length;i++){if(parseInt(sel.options[i].dataset.grade)===no){sel.selectedIndex=i;return;}}}
async function buildGradeSelects(tableType){
  if(!_pensionTable.length)_pensionTable=await DB.getInsuranceTable('pension');
  if(!_healthTable.length)_healthTable=await DB.getInsuranceTable('health');
  if(!_healthNursingTable.length)_healthNursingTable=await DB.getInsuranceTable('health_nursing');
  if(!_childSupportTable.length)_childSupportTable=await DB.getInsuranceTable('child_support');
  var useTable=tableType==='health_nursing'?_healthNursingTable:_healthTable;
  var pSel=document.getElementById('staffPensionGrade'),hSel=document.getElementById('staffHealthGrade'),cSel=document.getElementById('staffChildSupportGrade');
  var keep={p:_selectedGradeNo(pSel),h:_selectedGradeNo(hSel),c:_selectedGradeNo(cSel)};
  pSel.innerHTML='<option value="">選択してください</option>';
  hSel.innerHTML='<option value="">選択してください</option>';
  cSel.innerHTML='<option value="">選択してください</option>';
  _pensionTable.slice().sort(function(a,b){return a.grade-b.grade;}).forEach(function(r){pSel.innerHTML+='<option value="'+r.id+'" data-grade="'+r.grade+'">'+r.label+'（標準報酬 '+formatCurrency(r.standard)+'・本人 '+formatCurrency(r.employee)+'）</option>';});
  useTable.slice().sort(function(a,b){return a.grade-b.grade;}).forEach(function(r){hSel.innerHTML+='<option value="'+r.id+'" data-grade="'+r.grade+'">'+r.label+'（標準報酬 '+formatCurrency(r.standard)+'・本人 '+formatCurrency(r.employee)+'）</option>';});
  _childSupportTable.slice().sort(function(a,b){return a.grade-b.grade;}).forEach(function(r){cSel.innerHTML+='<option value="'+r.id+'" data-grade="'+r.grade+'">'+r.label+'（標準報酬 '+formatCurrency(r.standard)+'・本人 '+formatCurrency(r.employee)+'）</option>';});
  _selectGradeNo(pSel,keep.p);_selectGradeNo(hSel,keep.h);_selectGradeNo(cSel,keep.c);
  var lbl=document.getElementById('nursingCareLabel'),hlbl=document.getElementById('healthLabel');
  if(tableType==='health_nursing'){lbl.textContent='介護保険込み（40〜64歳）';lbl.style.background='#fef3c7';lbl.style.color='#92400e';hlbl.textContent='健康保険（介護保険込み・本人負担）';}
  else{lbl.textContent='介護保険なし';lbl.style.background='#dbeafe';lbl.style.color='#1d4ed8';hlbl.textContent='健康保険（本人負担）';}
  window._currentHealthTableType=tableType;
}

function updateNursingCareStatus(){
  var bd=document.getElementById('staffBirthdate').value,el=document.getElementById('nursingCareStatus');
  if(!bd){el.textContent='生年月日を入力すると自動判定';el.style.background='#f1f5f9';el.style.color='var(--text-muted)';return;}
  var age=calcAge(bd),nursing=isNursingCare(bd);
  if(nursing){el.textContent=age+'歳 ／ 介護保険第2号（40〜64歳）';el.style.background='#fef3c7';el.style.color='#92400e';}
  else{el.textContent=age+'歳 ／ 介護保険非該当';el.style.background='#f0fdf4';el.style.color='#166534';}
  if(document.getElementById('staffSocialInsurance').checked)buildGradeSelects(nursing?'health_nursing':'health');
}
function updateStaffTypeFields(){
  toggleOfficerCommute();var type=document.getElementById('staffType').value;document.getElementById('staffWageSection').style.display=type==='hourly'?'block':'none';document.getElementById('staffSalarySection').style.display=type!=='hourly'?'block':'none';}
function toggleSocialInsurance(){var checked=document.getElementById('staffSocialInsurance').checked;document.getElementById('socialInsuranceFields').style.display=checked?'block':'none';if(checked){var bd=document.getElementById('staffBirthdate').value;buildGradeSelects((bd&&isNursingCare(bd))?'health_nursing':'health');updateInsurancePreview();}}
function toggleEmploymentInsurance(){document.getElementById('employmentInsuranceFields').style.display=document.getElementById('staffEmploymentInsurance').checked?'block':'none';}
function updateInsurancePreview(){
  var pId=document.getElementById('staffPensionGrade').value,hId=document.getElementById('staffHealthGrade').value,cId=document.getElementById('staffChildSupportGrade').value;
  var useTable=(window._currentHealthTableType==='health_nursing')?_healthNursingTable:_healthTable;
  var p=getInsuranceAmountByGrade(pId,_pensionTable),h=getInsuranceAmountByGrade(hId,useTable),c=getInsuranceAmountByGrade(cId,_childSupportTable);
  document.getElementById('insurancePreviewPension').textContent=formatCurrency(p);
  document.getElementById('insurancePreviewHealth').textContent=formatCurrency(h);
  document.getElementById('insurancePreviewChildSupport').textContent=formatCurrency(c);
  document.getElementById('insurancePreviewTotal').textContent=formatCurrency(p+h+c);
}
function autoSelectGradeByMonthly(){
  var monthly=parseInt(document.getElementById('staffSalary').value)||parseInt(document.getElementById('staffWage').value)*160||0;
  if(!monthly)return;
  var useTable=(window._currentHealthTableType==='health_nursing')?_healthNursingTable:_healthTable;
  var p=findInsuranceGradeByMonthly(monthly,_pensionTable),h=findInsuranceGradeByMonthly(monthly,useTable),c=findInsuranceGradeByMonthly(monthly,_childSupportTable);
  if(p)document.getElementById('staffPensionGrade').value=p.id;
  if(h)document.getElementById('staffHealthGrade').value=h.id;
  if(c)document.getElementById('staffChildSupportGrade').value=c.id;
  updateInsurancePreview();showToast('報酬月額から等級を自動選択しました');
}
function updateCommuteTaxFree(){
  var km=parseFloat(document.getElementById('staffCommuteDistance').value)||0,limit=getCommuteTaxFreeLimit(km),el=document.getElementById('commuteTaxFreeInfo');
  if(km===0){el.style.display='none';return;}
  el.style.display='block';
  el.innerHTML=km<2?'⚠️ 2km未満のため通勤費は全額課税対象です。':'✅ <strong>非課税限度額: '+formatCurrency(limit)+'/月</strong>（片道'+km+'km）';
  el.style.background=km<2?'#fef3c7':'#f0fdf4';
}

async function saveStaff(){
  var staffNumber=document.getElementById('staffNumber').value.trim();
  var name=document.getElementById('staffName').value.trim();
  if(!staffNumber){showToast('登録番号を入力してください','error');return;}
  if(!name){showToast('氏名を入力してください','error');return;}
  var allS=await DB.getStaff();
  var dup=allS.find(function(s){return s.staff_number===staffNumber&&(!editingStaff||s.id!==editingStaff.id);});
  if(dup){showToast('登録番号 '+staffNumber+' は既に '+dup.name+' さんが使用しています','error');return;}
  var birthdate=document.getElementById('staffBirthdate').value;
  var tableType=(birthdate&&isNursingCare(birthdate))?'health_nursing':'health';
  var useTable=tableType==='health_nursing'?_healthNursingTable:_healthTable;
  var pensionGradeId=document.getElementById('staffPensionGrade').value;
  var healthGradeId=document.getElementById('staffHealthGrade').value;
  var childSupportGradeId=document.getElementById('staffChildSupportGrade').value;
  var record=editingStaff?Object.assign({},editingStaff):{};
  delete record._origWage; delete record._origSalary;
  var newWage=parseInt(document.getElementById('staffWage').value)||0;
  var newSalary=parseInt(document.getElementById('staffSalary').value)||0;
  if(editingStaff){
    var payFrom=document.getElementById('staffPayEffective').value; if(payFrom) payFrom=payFrom.slice(0,7)+'-01';
    var wageChanged=Number(editingStaff._origWage||0)!==newWage, salaryChanged=Number(editingStaff._origSalary||0)!==newSalary;
    if((wageChanged||salaryChanged)&&!payFrom){showToast('新しい時給・月給を何月の勤務分から使うか選んでください','error');return;}
    var hist=_editingPayHistory||[];
    if(wageChanged) hist=applyPayChange(hist,'wage',editingStaff._origWage,newWage,payFrom);
    if(salaryChanged) hist=applyPayChange(hist,'monthly_salary',editingStaff._origSalary,newSalary,payFrom);
    record.pay_history=hist;
  }
  Object.assign(record,{
    staff_number:String(staffNumber).trim(),name:name,birthdate:birthdate,
    gender:document.getElementById('staffGender').value,
    hire_date:document.getElementById('staffHireDate').value,
    payslip_type:document.getElementById('staffPayslipType').value,
    commute_fixed:parseInt(document.getElementById('staffCommuteFixed').value)||0,
    pension_number:    document.getElementById('staffPensionNumber').value.trim(),
    health_ins_number: document.getElementById('staffHealthInsNumber').value.trim(),
    emp_ins_number:    document.getElementById('staffEmpInsNumber').value.trim(),
    retire_date:   document.getElementById('staffRetireDate').value||null,
    retire_reason: document.getElementById('staffRetireReason').value.trim()||null,
    family_spouse:      document.getElementById('familySpouse').value||'none',
    family_over16:      parseInt(document.getElementById('familyOver16').value)||0,
    family_under16:     parseInt(document.getElementById('familyUnder16').value)||0,
    family_disabled:    parseInt(document.getElementById('familyDisabled').value)||0,
    family_cohab_disabled: parseInt(document.getElementById('familyCohabDisabled').value)||0,
    self_disabled:      document.getElementById('selfDisabled').checked,
    self_widow:         document.getElementById('selfWidow').checked,
    self_single_parent: document.getElementById('selfSingleParent').checked,
    self_student:       document.getElementById('selfStudent').checked,
    payslip_note:document.getElementById('staffPayslipNote').value.trim(),
    paid_leave_hours:parseFloat(document.getElementById('staffPaidLeaveHours').value)||(document.getElementById('staffType').value==='employee'?6:7.5),
    contribution_bonus:document.getElementById('staffContributionBonus').checked,
    lunch_break:document.getElementById('staffLunchBreak').checked,
    lunch_start:document.getElementById('staffLunchStart').value||'12:00',
    lunch_end:document.getElementById('staffLunchEnd').value||'13:00',
    lunch_break:document.getElementById('staffLunchBreak').checked,
    type:document.getElementById('staffType').value,
    wage:newWage,
    monthly_salary:newSalary,
    is_active:document.getElementById('staffActive').checked,
    tax_type:document.getElementById('staffTaxType').value,
    dependents:parseInt(document.getElementById('staffDependents').value)||0,
    address:document.getElementById('staffAddress').value.trim(),
    phone:document.getElementById('staffPhone').value.trim(),
    emergency_phone:document.getElementById('staffEmergencyPhone').value.trim(),
    emergency_name:document.getElementById('staffEmergencyName').value.trim(),
    email:document.getElementById('staffEmail').value.trim(),
    commute_distance:parseFloat(document.getElementById('staffCommuteDistance').value)||0,
    commute_daily_amount:parseInt(document.getElementById('staffCommuteDailyAmount').value)||0,
    social_insurance:document.getElementById('staffSocialInsurance').checked,
    pension_grade_id:pensionGradeId,health_grade_id:healthGradeId,
    child_support_grade_id:childSupportGradeId,health_table_type:tableType,
    pension_grade_no:_selectedGradeNo(document.getElementById('staffPensionGrade')),
    health_grade_no:_selectedGradeNo(document.getElementById('staffHealthGrade')),
    child_support_grade_no:_selectedGradeNo(document.getElementById('staffChildSupportGrade')),
    employment_insurance:document.getElementById('staffEmploymentInsurance').checked,
    employment_insurance_date:document.getElementById('staffEmploymentInsuranceDate').value,
    workers_comp:document.getElementById('staffWorkersComp').checked,
    pension:getInsuranceAmountByGrade(pensionGradeId,_pensionTable),
    health_insurance:getInsuranceAmountByGrade(healthGradeId,useTable),
    child_support:getInsuranceAmountByGrade(childSupportGradeId,_childSupportTable)
  });
  await DB.saveStaff(record);closeModal('staffModal');showToast('スタッフ情報を保存しました');loadStaffTab();
}

var attendanceFilters={year:currentYear(),month:currentMonth(),staff_id:''};
async function loadAttendanceTab(){
  document.getElementById('filterYear').value=attendanceFilters.year;
  document.getElementById('filterMonth').value=attendanceFilters.month;
  var staff=await DB.getStaff(),sel=document.getElementById('filterStaff');
  sel.innerHTML='<option value="">全スタッフ</option>';
  staff.forEach(function(s){var o=document.createElement('option');o.value=s.id;o.textContent=s.name;if(s.id===attendanceFilters.staff_id)o.selected=true;sel.appendChild(o);});
  loadAttendanceRecords();
}
async function loadAttendanceRecords(){
  attendanceFilters.year=parseInt(document.getElementById('filterYear').value);
  attendanceFilters.month=parseInt(document.getElementById('filterMonth').value);
  attendanceFilters.staff_id=document.getElementById('filterStaff').value;
  var allRecords=await DB.getAttendance({year:attendanceFilters.year,month:attendanceFilters.month}),staff=await DB.getStaff(),allLeaveAtt=await DB.getLeaveAll();
  var records=attendanceFilters.staff_id?allRecords.filter(function(r){return r.staff_id===attendanceFilters.staff_id;}):allRecords;
  var ymStr2b=attendanceFilters.year+'-'+String(attendanceFilters.month).padStart(2,'0');
  var leaveByDate={};
  allLeaveAtt.filter(function(r){return r.type==='use'&&r.date&&r.date.startsWith(ymStr2b);}).forEach(function(r){if(!leaveByDate[r.date])leaveByDate[r.date]={};leaveByDate[r.date][r.staff_id]=(leaveByDate[r.date][r.staff_id]||0)+(parseFloat(r.days)||1);});
  var staffMap={};staff.forEach(function(s){staffMap[s.id]=s;});
  var tbody=document.getElementById('attendanceTableBody');tbody.innerHTML='';
  var totalWage=0,totalMins=0,staffSummary={};
  // 有休のみ行（打刻なし・有休あり）を追加
  var leaveOnlyRows=[];
  allLeaveAtt.filter(function(r){
    return r.type==='use'&&r.date&&r.date.startsWith(ymStr2b)&&
    (!attendanceFilters.staff_id||r.staff_id===attendanceFilters.staff_id)&&
    !records.some(function(a){return a.staff_id===r.staff_id&&a.date===r.date;});
  }).forEach(function(r){
    var s=staffMap[r.staff_id];
    if(!s)return;
    var tr=document.createElement('tr');
    tr.style.background='#f0fdf4';
    tr.innerHTML=
      '<td>'+formatDateJP(r.date)+'</td>'+
      '<td><strong>'+s.name+'</strong></td>'+
      '<td colspan="8" style="text-align:center;color:#16a34a;font-weight:700;">🌿 有休取得　'+r.days+'日'+(r.hours>0?' ('+r.hours+'時間)':'')+'</td>'+
      '<td><button class="btn-sm btn-edit" onclick="switchTab(\'leave\')">🏖️</button></td>';
    // 日付順で挿入
    leaveOnlyRows.push({date:r.date,tr:tr});
  });
  records.forEach(function(r){
    var s=staffMap[r.staff_id]||{};
    var lunchBreak=s.lunch_break||false;
    var _outTime=r.clock_out_actual||r.clock_out_calc; // 実打刻優先
    // 昼休み：レコードに設定があればそちらを優先、なければスタッフ設定
    var _lb=r.lunch_break!==undefined?r.lunch_break:(s&&s.lunch_break);
    var _ls=r.lunch_start||(s&&s.lunch_start);
    var _le=r.lunch_end||(s&&s.lunch_end);
    var workMins=_outTime?calcWorkMinutes(r.clock_in_calc,_outTime,_lb,_ls,_le):0;
    // 有休時間は勤務時間に加算しない（含み済み）
    var dailyWage=_outTime&&s.type==='hourly'?calcDailyWage(r.clock_in_calc,_outTime,wageAt(s,r.date)||r.wage_at_date||0,r.is_special_day,_lb,_ls,_le):0;
    var commuteAmt=r.clock_in_actual&&s.commute_daily_amount?s.commute_daily_amount:0;
    totalMins+=workMins;
    if(!staffSummary[r.staff_id])staffSummary[r.staff_id]={name:s.name||'不明',mins:0,wage:0,wageMins:0,days:0,commute:0};
    staffSummary[r.staff_id].mins+=workMins;
    // 合計は給与計算と同じく「分×時給」を合計してから1回だけ切り捨て
    if(_outTime&&s.type==='hourly') staffSummary[r.staff_id].wageMins+=workMins*(wageAt(s,r.date)||r.wage_at_date||0);
    if(r.clock_in_actual){staffSummary[r.staff_id].days++;staffSummary[r.staff_id].commute+=commuteAmt;}
    var isMissingOut=r.clock_in_actual&&!r.clock_out_actual;
    var hasLeave=leaveByDate[r.date]&&leaveByDate[r.date][r.staff_id];
    var leaveBadge=hasLeave?'<span class="monthly-leave-badge">有休'+leaveByDate[r.date][r.staff_id]+'日</span> ':'';
    var tr=document.createElement('tr');if(isMissingOut)tr.classList.add('missing-clockout');if(r.is_special_day)tr.classList.add('special-day-row');
    tr.innerHTML='<td>'+formatDateJP(r.date)+'</td><td>'+(s.name||'不明')+' '+leaveBadge+'</td>'+
      '<td>'+(r.clock_in_actual||'-')+'</td>'+'<td>'+(r.clock_out_actual?r.clock_out_actual:(function(){if(!isMissingOut)return '-';var today=todayStr();if(r.date!==today)return '<span style="color:#dc2626;font-weight:700;">⚠️ 退勤忘れ</span>';var nowM=new Date().getHours()*60+new Date().getMinutes();var inM=timeToMinutes(r.clock_in_actual||'00:00');return (nowM-inM)>600?'<span style="color:#dc2626;font-weight:700;">⚠️ 退勤忘れ</span>':'<span style="color:#16a34a;font-weight:700;">🟢 勤務中</span>';})())+'</td>'+
      '<td>'+(r.clock_in_calc||'-')+'</td><td>'+((r.clock_out_actual||r.clock_out_calc)||'-')+'</td>'+
      '<td>'+(workMins?formatWorkTime(workMins):'-')+'</td>'+
      '<td>'+(dailyWage?formatCurrency(dailyWage):'-')+'</td>'+
      '<td>'+(r.clock_in_actual&&commuteAmt?formatCurrency(commuteAmt):'-')+'</td>'+
      '<td>'+(r.is_special_day?'<span class="badge badge-special">⭐ 特別</span>':'-')+'</td>'+
      '<td><button class="btn-sm btn-edit" onclick="openAttendanceEditModal(\''+r.id+'\')">✏️</button> <button class="btn-sm btn-delete" onclick="deleteAttendance(\''+r.id+'\')">🗑️</button></td>';
    leaveOnlyRows.push({date:r.date,tr:tr});
  });
  // 打刻行と有休のみの行を日付の新しい順に表示
  leaveOnlyRows.sort(function(a,b){ return a.date<b.date?1:(a.date>b.date?-1:0); }).forEach(function(x){ tbody.appendChild(x.tr); });
  if(!leaveOnlyRows.length) tbody.innerHTML='<tr><td colspan="11" class="empty-cell">データがありません</td></tr>';
  // 有休（有休だけの月の人も含める）
  allLeaveAtt.filter(function(l){return l.type==='use'&&l.date&&l.date.startsWith(ymStr2b)&&(!attendanceFilters.staff_id||l.staff_id===attendanceFilters.staff_id);}).forEach(function(l){
    var s=staffMap[l.staff_id]; if(!s) return;
    if(!staffSummary[l.staff_id]) staffSummary[l.staff_id]={name:s.name||'不明',mins:0,wage:0,wageMins:0,days:0,commute:0};
  });
  Object.keys(staffSummary).forEach(function(k){ staffSummary[k].wage=Math.ceil(staffSummary[k].wageMins/60); totalWage+=staffSummary[k].wage;
    staffSummary[k].leave = staffMap[k] ? monthLeaveSummary(staffMap[k], allLeaveAtt, attendanceFilters.year, attendanceFilters.month) : {days:0,mins:0,pay:0}; });
  document.getElementById('attendanceTotalTime').textContent=formatWorkTime(totalMins);
  document.getElementById('attendanceTotalWage').textContent=formatCurrency(totalWage);
  var sb=document.getElementById('staffSummaryBody');sb.innerHTML='';
  var keys=Object.keys(staffSummary);
  if(!keys.length){sb.innerHTML='<tr><td colspan="7" class="empty-cell">データがありません</td></tr>';}
  else keys.forEach(function(k){var s=staffSummary[k],tr=document.createElement('tr');var lv=s.leave||{days:0,mins:0};tr.innerHTML='<td>'+s.name+'</td><td>'+s.days+'日</td><td>'+formatWorkTime(s.mins)+'</td><td id="sum-leave-'+k+'" style="color:var(--success);font-weight:700;font-size:.85rem;">'+(lv.mins>0?'🌿 '+lv.days+'日・'+formatWorkTime(lv.mins):'-')+'</td><td>'+formatCurrency(s.wage)+'</td><td>'+formatCurrency(s.commute)+'</td>'+'<td><button class="btn-sm btn-edit" onclick="openStaffDetail(\''+k+'\')">'+'📋 詳細</button></td>';sb.appendChild(tr);});
  // 時給スタッフの有休手当（月次入力で時間数を入れている人は、その時間に含む）
  var _fy=attendanceFilters.year,_fm=attendanceFilters.month;
  keys.forEach(async function(k){
    var st=staffMap[k]||{}, lv=staffSummary[k].leave||{mins:0,pay:0}, lcell=document.getElementById('sum-leave-'+k);
    if(st.type!=='hourly' || !lcell || !(lv.mins>0)) return;
    var info=await leavePayForDisplay(st,_fy,_fm,allLeaveAtt);
    if(!document.body.contains(lcell)) return;
    lcell.innerHTML += '<br><span style="font-size:.72rem;font-weight:500;"'+(info.avg?' title="'+averageWageNote(info.avg)+'"':'')+'>'+(info.manual?'月次入力の時間に含む':'有休手当 '+formatCurrency(info.pay)+(info.avg?'（平均賃金）':''))+'</span>';
  });
}
// ============================================================
// 個人勤務詳細
// ============================================================
async function openStaffDetail(staffId) {
  var year  = attendanceFilters.year;
  var month = attendanceFilters.month;
  var staff = await DB.getStaff();
  var s = staff.find(function(x){ return x.id === staffId; });
  if (!s) return;

  var allRecords = await DB.getAttendance({ year: year, month: month });
  var records = allRecords.filter(function(r){ return r.staff_id === staffId; });
  var ymD = year + '-' + String(month).padStart(2,'0');
  var leavesD = (await DB.getLeaveAll()).filter(function(l){ return l.staff_id === staffId && l.type === 'use' && l.date && l.date.indexOf(ymD) === 0; });
  var isHourlyD = s.type === 'hourly';
  var totalLeaveMins = 0, wageMinsD = 0;
  var _lvDisp = isHourlyD ? await leavePayForDisplay(s, year, month, leavesD) : null;
  // その日の有休（時間・時給スタッフは手当）
  function leaveOfDay(ds){
    var ls = leavesD.filter(function(l){ return l.date === ds; });
    if(!ls.length) return null;
    var days = ls.reduce(function(a,l){ return a + (parseFloat(l.days)||1); }, 0);
    var mins = ls.reduce(function(a,l){ return a + Math.round(leaveHoursOf(s, l) * 60); }, 0);
    var pay = 0;
    if(_lvDisp && !_lvDisp.manual) pay = _lvDisp.avg ? leavePayByAverage(_lvDisp.avg.daily, days) : Math.ceil(mins * wageAt(s, ds) / 60);
    return { days: days, mins: mins, pay: pay };
  }
  function leaveRowHtml(d, dowName, dowStyle, lv, extra){
    return '<td style="font-weight:700;">' + d + '日</td>' +
      '<td style="' + dowStyle + '">' + dowName + '</td>' +
      '<td colspan="4" style="color:var(--success);font-weight:700;">🌿 有休'+(extra?'（同日）':'取得')+'　' + lv.days + '日</td>' +
      '<td style="font-weight:700;color:var(--success);">' + formatWorkTime(lv.mins) + '</td>' +
      '<td style="color:var(--text-muted);">-</td>' +
      '<td style="color:var(--success);">' + (lv.pay ? formatCurrency(lv.pay) : '-') + '</td>' +
      '<td></td><td></td>';
  }
  var dayNames = ['日','月','火','水','木','金','土'];

  // パネル切り替え
  document.getElementById('staffListPanel').style.display = 'none';
  document.getElementById('staffDetailPanel').style.display = 'block';
  document.getElementById('staffDetailName').textContent = s.name + ' さん';
  document.getElementById('staffDetailPeriod').textContent = year + '年' + month + '月度';

  // 昼休み情報
  var lunchInfo = document.getElementById('detailLunchInfo');
  if (s.lunch_break && s.lunch_start && s.lunch_end) {
    lunchInfo.textContent = '🕐 昼休み設定あり：' + s.lunch_start + ' 〜 ' + s.lunch_end + '（出勤時間から自動控除）';
    lunchInfo.style.display = 'block';
  } else {
    lunchInfo.textContent = '昼休み設定なし';
    lunchInfo.style.display = 'block';
  }

  // 月の全日付を生成
  var daysInMonth = new Date(year, month, 0).getDate();
  var totalDays = 0, totalMins = 0, totalWage = 0, totalCommute = 0;
  var tbody = document.getElementById('staffDetailBody');
  tbody.innerHTML = '';

  for (var d = 1; d <= daysInMonth; d++) {
    var dateStr = year + '-' + String(month).padStart(2,'0') + '-' + String(d).padStart(2,'0');
    var date    = new Date(year, month-1, d);
    var dow     = date.getDay();
    var dowName = dayNames[dow];
    var r = records.find(function(x){ return x.date === dateStr; });
    var isWeekend = dow === 0 || dow === 6;
    var rowStyle  = isWeekend ? (dow===0?'background:#fff5f5':'background:#f0f5ff') : '';
    var dowStyle  = dow===0?'color:#dc2626;font-weight:700':dow===6?'color:#1d4ed8;font-weight:700':'';

    var tr = document.createElement('tr');
    tr.style.cssText = rowStyle;

    if (r && r.clock_in_actual) {
      var _out2 = r.clock_out_actual||r.clock_out_calc;
      var _dlb = r.lunch_break !== undefined && r.lunch_break !== null ? r.lunch_break : s.lunch_break;
      var _dls = r.lunch_start || s.lunch_start, _dle = r.lunch_end || s.lunch_end;
      var workMins = _out2 ? calcWorkMinutes(r.clock_in_calc, _out2, _dlb, _dls, _dle) : 0;
      var lunchMins = 0;
      if (s.lunch_break && s.lunch_start && s.lunch_end && _out2) {
        var rawMins = calcWorkMinutes(r.clock_in_calc, _out2, false, null, null);
        lunchMins = rawMins - workMins;
      }
      var dailyWage = (_out2 && s.type==='hourly') ? calcDailyWage(r.clock_in_calc, _out2, wageAt(s, r.date)||r.wage_at_date||0, r.is_special_day, _dlb, _dls, _dle) : 0;
      var commuteAmt = s.commute_daily_amount || 0;
      var isMissingOut = !r.clock_out_actual;

      totalDays++;
      totalMins  += workMins;
      if(_out2 && isHourlyD) wageMinsD += workMins * (wageAt(s, r.date)||r.wage_at_date||0);
      totalCommute += commuteAmt;

      tr.innerHTML =
        '<td style="font-weight:700;">' + d + '日</td>' +
        '<td style="' + dowStyle + '">' + dowName + '</td>' +
        '<td style="color:#16a34a;font-weight:700;">' + (r.clock_in_actual||'-') + '</td>' +
        '<td style="color:' + (isMissingOut?'#f59e0b':'#dc2626') + ';font-weight:700;">' + (r.clock_out_actual||(isMissingOut?'⚠️ 未退勤':'-')) + '</td>' +
        '<td>' + (r.clock_in_calc||'-')  + '</td>' +
        '<td>' + (r.clock_out_actual||r.clock_out_calc||'-') + '</td>' +
        '<td style="font-weight:700;">' + (workMins ? formatWorkTime(workMins) : '-') + '</td>' +
        '<td style="color:var(--text-muted);">' + (lunchMins > 0 ? formatWorkTime(lunchMins) : '-') + '</td>' +
        '<td>' + (dailyWage ? formatCurrency(dailyWage) : '-') + '</td>' +
        '<td>' + (r.is_special_day ? '<span class="badge badge-special">⭐</span>' : '') + '</td>' +
        '<td><button class="btn-sm btn-edit" onclick="openAttendanceEditModal(\'' + r.id + '\')">✏️</button></td>';
    } else if (leaveOfDay(dateStr)) {
      // 有休のみの日
      var lvd = leaveOfDay(dateStr);
      totalLeaveMins += lvd.mins;
      tr.style.cssText = 'background:#eaf7ef';
      tr.innerHTML = leaveRowHtml(d, dowName, dowStyle, lvd, false);
    } else {
      // 未出勤
      tr.innerHTML =
        '<td style="font-weight:700;">' + d + '日</td>' +
        '<td style="' + dowStyle + '">' + dowName + '</td>' +
        '<td colspan="9" style="color:var(--text-muted);font-size:.82rem;">' + (isWeekend ? '休日' : '－') + '</td>';
    }
    tbody.appendChild(tr);
    // 出勤した日に有休（半日など）もある場合は、もう1行
    if (r && r.clock_in_actual && leaveOfDay(dateStr)) {
      var lvx = leaveOfDay(dateStr), tr2 = document.createElement('tr');
      totalLeaveMins += lvx.mins;
      tr2.style.cssText = 'background:#eaf7ef';
      tr2.innerHTML = leaveRowHtml(d, dowName, dowStyle, lvx, true);
      tbody.appendChild(tr2);
    }
  }
  // 支給額合計：勤務分（分×時給の合計を1回切り上げ）＋有休手当（月次入力の時間がある時は含み済み）
  totalWage = isHourlyD ? Math.ceil(wageMinsD / 60) + (_lvDisp ? _lvDisp.pay : 0) : 0;

  // サマリー更新
  document.getElementById('detailTotalDays').textContent   = totalDays + '日';
  document.getElementById('detailTotalTime').innerHTML     = formatWorkTime(totalMins + totalLeaveMins) +
    (totalLeaveMins > 0 ? '<div style="font-size:.72rem;color:var(--success);margin-top:2px;">うち有休 '+formatWorkTime(totalLeaveMins)+'</div>' : '');
  document.getElementById('detailTotalWage').innerHTML     = formatCurrency(totalWage) +
    (_lvDisp && _lvDisp.avg && _lvDisp.pay ? '<div style="font-size:.68rem;color:var(--success);margin-top:2px;line-height:1.4;">うち有休手当 '+formatCurrency(_lvDisp.pay)+'<br>'+averageWageNote(_lvDisp.avg)+'</div>' : '');
  document.getElementById('detailTotalCommute').textContent = formatCurrency(totalCommute);
}

function closeStaffDetail() {
  document.getElementById('staffDetailPanel').style.display = 'none';
  document.getElementById('staffListPanel').style.display   = 'block';
}

async function openAttendanceAddModal(preDate, preStaffId){
  document.getElementById('attendanceModalTitle').textContent='打刻の手動追加';document.getElementById('attendanceId').value='';
  var staff=await DB.getStaff(),sel=document.getElementById('attendanceStaff');sel.innerHTML='';
  staff.filter(function(s){return s.is_active;}).forEach(function(s){var o=document.createElement('option');o.value=s.id;o.textContent=s.name;sel.appendChild(o);});
  document.getElementById('attendanceDate').value=preDate||todayStr();
  if(preStaffId){document.getElementById('attendanceStaff').value=preStaffId;}
  ['attendanceClockIn','attendanceClockOut','attendanceWage','attendanceNotes'].forEach(function(id){document.getElementById(id).value='';});
  // スタッフが選択されていれば時給・昼休み設定を自動セット
  var preStaff = preStaffId ? staff.find(function(x){return x.id===preStaffId;}) : null;
  if(preStaff){
    var _w=wageAt(preStaff,document.getElementById('attendanceDate').value||todayStr()); if(_w) document.getElementById('attendanceWage').value=_w;
    // スタッフの昼休み設定を引き継ぐ
    document.getElementById('attendanceLunchStart').value = preStaff.lunch_start||'12:00';
    document.getElementById('attendanceLunchEnd').value   = preStaff.lunch_end||'13:00';
    setAttendanceLunch(!!preStaff.lunch_break);
  } else {
    document.getElementById('attendanceLunchStart').value = '12:00';
    document.getElementById('attendanceLunchEnd').value   = '13:00';
    setAttendanceLunch(false);
  }
  document.getElementById('attendanceSpecial').checked=false;
  document.getElementById('btnDeleteAttendance').style.display='none';
  openModal('attendanceModal');
}
async function openAttendanceEditModal(id, yearHint, monthHint){
  // IDで直接取得（最も確実な方法）
  var r = await DB.getAttendanceById(id);
  // 直接取得できない場合は年月でフィルターして検索
  if(!r){
    var year  = yearHint  || parseInt((document.getElementById('filterYear')||document.getElementById('monthlyYear')).value);
    var month = monthHint || parseInt((document.getElementById('filterMonth')||document.getElementById('monthlyMonth')).value);
    var records = await DB.getAttendance({year:year, month:month});
    r = records.find(function(x){ return x.id===id; });
  }
  if(!r){showToast('レコードが見つかりません','error');return;}
  document.getElementById('attendanceModalTitle').textContent='打刻の修正';document.getElementById('attendanceId').value=r.id;
  var staff=await DB.getStaff(),sel=document.getElementById('attendanceStaff');sel.innerHTML='';
  staff.forEach(function(s){var o=document.createElement('option');o.value=s.id;o.textContent=s.name;if(s.id===r.staff_id)o.selected=true;sel.appendChild(o);});
  document.getElementById('attendanceDate').value=r.date;
  document.getElementById('attendanceClockIn').value=r.clock_in_actual||'';
  document.getElementById('attendanceClockOut').value=r.clock_out_actual||'';
  document.getElementById('attendanceWage').value=r.wage_at_date||'';
  document.getElementById('attendanceSpecial').checked=r.is_special_day||false;
  document.getElementById('attendanceNotes').value=r.notes||'';
  // 編集時は削除ボタンを表示
  var delBtn=document.getElementById('btnDeleteAttendance');
  delBtn.style.display='block';
  delBtn.dataset.id=r.id;
  // 保存済みの昼休み設定を読み込む
  var _ls = staff.find(function(x){ return x.id === r.staff_id; }) || {};
  var hasLunchEdit = r.lunch_break !== undefined && r.lunch_break !== null ? !!r.lunch_break : !!_ls.lunch_break;
  document.getElementById('attendanceLunchStart').value = r.lunch_start||_ls.lunch_start||'12:00';
  document.getElementById('attendanceLunchEnd').value   = r.lunch_end||_ls.lunch_end||'13:00';
  setAttendanceLunch(hasLunchEdit);
  openModal('attendanceModal');
}
async function saveAttendance(){
  var id=document.getElementById('attendanceId').value,staff_id=document.getElementById('attendanceStaff').value;
  var date=document.getElementById('attendanceDate').value,clockIn=document.getElementById('attendanceClockIn').value;
  var clockOut=document.getElementById('attendanceClockOut').value;
  if(!date||!staff_id){showToast('日付とスタッフを入力してください','error');return;}
  if(!clockIn){showToast('出勤時刻を入力してください','error');return;}
  var lunchBreakEdit = document.getElementById('attendanceLunchBreak').checked;
  var record={
    staff_id:staff_id, date:date,
    clock_in_actual:clockIn, clock_out_actual:clockOut||null,
    clock_in_calc:roundUpClockIn(clockIn), clock_out_calc:clockOut||null,
    wage_at_date:parseInt(document.getElementById('attendanceWage').value)||0,
    is_special_day:document.getElementById('attendanceSpecial').checked,
    notes:document.getElementById('attendanceNotes').value,
    lunch_break: lunchBreakEdit,
    lunch_start: lunchBreakEdit ? document.getElementById('attendanceLunchStart').value : null,
    lunch_end:   lunchBreakEdit ? document.getElementById('attendanceLunchEnd').value   : null,
  };
  if(id)record.id=id;
  await DB.saveAttendance(record);closeModal('attendanceModal');showToast('保存しました');
  loadAttendanceRecords();
  // 月別出勤表が開いていれば更新
  if(document.getElementById('tab-monthly').style.display!=='none') loadMonthlyTab();
}
async function deleteAttendance(id){if(!confirmAction('この打刻記録を削除しますか？'))return;await DB.deleteAttendance(id);showToast('削除しました');loadAttendanceRecords();}
async function deleteAttendanceFromModal(){
  var id=document.getElementById('btnDeleteAttendance').dataset.id;
  if(!id||!confirmAction('この打刻記録を削除しますか？'))return;
  await DB.deleteAttendance(id);
  closeModal('attendanceModal');
  showToast('削除しました');
  loadAttendanceRecords();
}
function openCsvModal(){document.getElementById('csvPreviewArea').style.display='none';document.getElementById('csvFile').value='';document.getElementById('csvPreviewBody').innerHTML='';openModal('csvModal');}
var csvParsedData=[];
async function previewCsv(){
  var file=document.getElementById('csvFile').files[0];if(!file){showToast('ファイルを選択してください','error');return;}
  var text=await file.text(),lines=text.split('\n').filter(function(l){return l.trim();}),staff=await DB.getStaff();
  csvParsedData=[];var tbody=document.getElementById('csvPreviewBody');tbody.innerHTML='';
  var dl=(lines[0].indexOf('スタッフ')>=0||lines[0].indexOf('date')>=0||lines[0].indexOf('日付')>=0)?lines.slice(1):lines;
  for(var i=0;i<dl.length;i++){var cols=dl[i].split(',').map(function(c){return c.trim().replace(/"/g,'');});if(cols.length<3)continue;var sn=cols[0],date=cols[1],ci=cols[2],co=cols[3];var ms=staff.find(function(s){return s.name===sn;});var ok=ms&&date&&ci;var tr=document.createElement('tr');tr.style.color=ok?'':'#dc2626';tr.innerHTML='<td>'+sn+' '+(ms?'✅':'❌未登録')+'</td><td>'+date+'</td><td>'+ci+'</td><td>'+(co||'-')+'</td>';tbody.appendChild(tr);if(ok)csvParsedData.push({staff_id:ms.id,date:date,clock_in_actual:ci,clock_out_actual:co||null,clock_in_calc:roundUpClockIn(ci),clock_out_calc:co||null,wage_at_date:ms.wage||0,is_special_day:false,notes:'CSVインポート'});}
  document.getElementById('csvPreviewArea').style.display='block';document.getElementById('csvImportCount').textContent=csvParsedData.length+'件インポート可能';
}
async function importCsv(){if(!csvParsedData.length){showToast('データがありません','error');return;}if(!confirmAction(csvParsedData.length+'件インポートしますか？'))return;for(var i=0;i<csvParsedData.length;i++)await DB.saveAttendance(csvParsedData[i]);closeModal('csvModal');showToast(csvParsedData.length+'件インポートしました');loadAttendanceRecords();}
function downloadCsvTemplate(){var a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['スタッフ名,日付,出勤時刻,退勤時刻\n田中 花子,2026-05-01,09:00,18:00'],{type:'text/csv;charset=utf-8;'}));a.download='timecard_template.csv';a.click();}

async function loadSpecialTab(){
  var days=await DB.getSpecialDays(),tbody=document.getElementById('specialTableBody');tbody.innerHTML='';
  if(!days.length){tbody.innerHTML='<tr><td colspan="3" class="empty-cell">手動追加の特別日はありません</td></tr>';}
  else days.slice().sort(function(a,b){return a.date>b.date?-1:1;}).forEach(function(d){var tr=document.createElement('tr');tr.innerHTML='<td>'+formatDateJP(d.date)+'</td><td>'+(d.reason||'-')+'</td><td><button class="btn-sm btn-edit" onclick="openSpecialEditModal(\''+d.id+'\',\''+d.date+'\',\''+((d.reason||'').replace(/'/g,"\\'"))+'\')">✏️ 編集</button> <button class="btn-sm btn-delete" onclick="deleteSpecialDay(\''+d.id+'\')">🗑️ 削除</button></td>';tbody.appendChild(tr);});
  document.getElementById('autoRulesList').innerHTML='<li>🗓️ 日曜日</li><li>🎌 日本の祝日</li><li>📝 下の一覧に手動で追加した日</li>';
}
function openSpecialEditModal(id,date,reason){document.getElementById('specialEditId').value=id;document.getElementById('specialEditDate').value=date;document.getElementById('specialEditReason').value=reason;openModal('specialModal');}
async function addSpecialDay(){var date=document.getElementById('newSpecialDate').value,reason=document.getElementById('newSpecialReason').value.trim();if(!date){showToast('日付を入力してください','error');return;}var existing=await DB.getSpecialDays();if(existing.some(function(d){return d.date===date;})){showToast('この日付はすでに登録済みです','error');return;}await DB.saveSpecialDay({date:date,reason:reason});document.getElementById('newSpecialDate').value='';document.getElementById('newSpecialReason').value='';showToast('特別日を追加しました');loadSpecialTab();}
async function saveSpecialDay(){var id=document.getElementById('specialEditId').value,date=document.getElementById('specialEditDate').value,reason=document.getElementById('specialEditReason').value.trim();if(!date){showToast('日付を入力してください','error');return;}await DB.saveSpecialDay({id:id,date:date,reason:reason});closeModal('specialModal');showToast('更新しました');loadSpecialTab();}
async function deleteSpecialDay(id){if(!confirmAction('削除しますか？'))return;await DB.deleteSpecialDay(id);showToast('削除しました');loadSpecialTab();}

async function loadPayrollTab(){document.getElementById('payrollYear').value=currentYear();document.getElementById('payrollMonth').value=currentMonth();await loadPayrollSummary();}

// ============================================================
// 給与計算の共通処理（明細・集計・確定で同じ計算を使う）
// ============================================================
async function loadPayrollContext(year, month){
  _payslipSettings = null;
  var res = await Promise.all([
    DB.getStaff(), DB.getAttendance({year:year,month:month}), DB.getTaxTable('kou'), DB.getTaxTable('otsu'),
    DB.getInsuranceTable('pension'), DB.getInsuranceTable('health'), DB.getInsuranceTable('health_nursing'),
    DB.getInsuranceTable('child_support'), DB.getLeaveAll(), getPayslipSettings(),
    DB.getEmpInsRates().catch(function(){ return []; })
  ]);
  if(res[10] && res[10].length) window._empInsRatesCache = res[10];
  return {
    year:year, month:month, staff:res[0], records:res[1], taxKou:res[2], taxOtsu:res[3],
    tables:{ pension:res[4], health:res[5], healthNursing:res[6], childSupport:res[7] },
    leaves:res[8], settings:res[9]
  };
}

async function computeForStaff(ctx, staff, depth){
  if(depth === undefined) depth = 2;
  var monthlyData = await getMonthlyInput(ctx.year, ctx.month, staff.id);
  var myLeaves = ctx.leaves.filter(function(l){ return l.staff_id === staff.id; });
  // 時給スタッフがこの月に有休を取っていれば、平均賃金を出す（直前3か月の給与から）
  var leaveAvg = null;
  if(staff.type === 'hourly' && depth > 0 && monthLeaveSummary(staff, myLeaves, ctx.year, ctx.month).days > 0){
    try { leaveAvg = await calcAverageWageFor(staff, ctx.year, ctx.month, depth); } catch(e){ console.warn('平均賃金の計算に失敗', e); }
  }
  return computePayslipData({
    staff: staff, year: ctx.year, month: ctx.month, monthlyData: monthlyData,
    records: ctx.records.filter(function(r){ return r.staff_id === staff.id; }),
    leaves: myLeaves, leaveAvg: leaveAvg,
    settings: ctx.settings, tables: ctx.tables, taxKou: ctx.taxKou, taxOtsu: ctx.taxOtsu
  });
}

// ---- 平均賃金（有休手当用）----
var _ctxCache = {};
async function getPayrollContextCached(year, month){
  var key = year+'-'+month, c = _ctxCache[key];
  if(c && Date.now() - c.at < 60000) return c.ctx;
  var ctx = await loadPayrollContext(year, month);
  _ctxCache[key] = { at: Date.now(), ctx: ctx };
  return ctx;
}
// その月の支給合計と出勤日数（確定済みなら確定時の金額）
async function getMonthPayForAverage(staff, year, month, depth){
  var c = await DB.getPayrollConfirmed(year, month);
  var cd = c && c.staffData ? c.staffData[staff.id] : null;
  if(cd) return { year:year, month:month, totalPay: _numFromConfirmed(cd.payTotalNum, cd.payTotal), workDays: parseInt(cd.workDays)||0, confirmed:true };
  var ctx = await getPayrollContextCached(year, month);
  var st = ctx.staff.find(function(x){ return x.id === staff.id; }) || staff;
  if(!isEmployedInMonth(st, year, month)) return { year:year, month:month, totalPay:0, workDays:0 };
  var d = await computeForStaff(ctx, st, depth);
  return { year:year, month:month, totalPay: d.totalPay, workDays: d.workDays };
}
// 有休を取った月の直前3か月で平均賃金を計算（入社3か月未満は入社日から）
async function calcAverageWageFor(staff, year, month, depth){
  var months = [];
  for(var i=3; i>=1; i--){ var y=year, m=month-i; while(m<=0){ m+=12; y--; } months.push({ year:y, month:m }); }
  var start = monthStartStr(months[0].year, months[0].month), end = monthEndStr(months[2].year, months[2].month);
  if(staff.hire_date && staff.hire_date > start) start = staff.hire_date;
  if(start > end) return null;
  var calDays = Math.round((parseDate(end) - parseDate(start)) / 86400000) + 1;
  var data = [];
  for(var k=0; k<months.length; k++){
    var mm = months[k];
    if(monthEndStr(mm.year, mm.month) < start) continue;
    data.push(await getMonthPayForAverage(staff, mm.year, mm.month, (depth||1) - 1));
  }
  return calcAverageDailyWage(data, calDays);
}
// 勤怠管理などの表示用：その月の有休手当（月次入力で時間数を入れている人は0＝含み済み）
async function leavePayForDisplay(staff, year, month, leaves){
  var lv = monthLeaveSummary(staff, leaves, year, month);
  if(staff.type !== 'hourly' || !(lv.days > 0)) return { pay: 0, avg: null, lv: lv, manual: false };
  var avg = null;
  try { avg = await calcAverageWageFor(staff, year, month, 2); } catch(e){}
  return { pay: avg ? leavePayByAverage(avg.daily, lv.days) : lv.pay, avg: avg, lv: lv, manual: false };
}
function averageWageNote(avg){
  if(!avg) return '';
  var ms = avg.months.map(function(x){ return x.month+'月'; }).join('・');
  var f = function(v){ return v.toLocaleString('ja-JP',{minimumFractionDigits:2,maximumFractionDigits:2}); };
  return avg.usedMinimum
    ? '平均賃金 '+f(avg.daily)+'円/日（'+ms+'の支給合計 '+formatCurrency(avg.total)+' ÷ 出勤'+avg.workDays+'日 × 60%＝最低保障額。暦日'+avg.divisor+'日で割った '+f(avg.byCal)+'円より高いため）'
    : '平均賃金 '+f(avg.daily)+'円/日（'+ms+'の支給合計 '+formatCurrency(avg.total)+' ÷ '+avg.divisor+'日〔暦日'+avg.calDays+'日−1日〕）';
}

function payrollStaffList(allStaff, year, month){
  return allStaff.filter(function(s){ return s.type !== 'contract' && isEmployedInMonth(s, year, month); })
    .sort(function(a,b){
      var na=parseInt(a.staff_number||9999), nb=parseInt(b.staff_number||9999);
      if(na!==nb) return na-nb;
      return String(a.staff_number||'').localeCompare(String(b.staff_number||''));
    });
}

// ============================================================
// 月次給与集計
// ============================================================
var _payrollGen = 0;          // 月切り替え時に古い計算結果を捨てるための世代番号
var _payrollResults = null;   // { year, month, done, ctx, list:[{staff, data}] }

function showPayslipFromConfirmed(btn){
  showConfirmedPayslip(btn.dataset.sid, parseInt(btn.dataset.year), parseInt(btn.dataset.month));
}

async function syncAllPayroll(){
  await loadPayrollSummary();
  showToast('全員の明細を更新しました');
}

function _setConfirmBtn(state){
  var b = document.getElementById('btnConfirmPayroll');
  if(!b) return;
  b.disabled = (state !== 'ready');
  b.textContent = state === 'ready' ? '🔒 給与を確定する' : '⏳ 計算中...';
}

async function confirmPayroll(){
  var year  = parseInt(document.getElementById('payrollYear').value);
  var month = parseInt(document.getElementById('payrollMonth').value);
  var pr = _payrollResults;
  if(!pr || !pr.done || pr.year !== year || pr.month !== month){
    showToast('計算が終わってから確定してください','error'); return;
  }
  if(!confirmAction(year+'年'+month+'月分の給与を確定します。確定後は税率等が変わっても金額・明細が変更されません。よろしいですか？')) return;
  showToast('確定データを保存中...');
  var confirmedData = { year:year, month:month, confirmed_at: new Date().toISOString(), version:2, staffData:{} };
  pr.list.forEach(function(item){
    var d = item.data, s = item.staff;
    var built = buildPayslipHtml(d, pr.ctx.settings);
    confirmedData.staffData[s.id] = {
      name: s.name, type: staffTypeLabel(s.type), staff_number: s.staff_number || '',
      workDays: d.workDays+'日', workTime: formatWorkTime(d.totalMins),
      payTotal: formatCurrency(d.totalPay), dedTotal: formatCurrency(d.totalDeduction), netPay: formatCurrency(d.netPay),
      payTotalNum: d.totalPay, dedTotalNum: d.totalDeduction, netPayNum: d.netPay,
      html: built.html, oldHtml: built.oldHtml,
      ledger: ledgerFromPayslip(d)   // 賃金台帳用の内訳（確定時点）
    };
  });
  try {
    await DB.savePayrollConfirmed(year, month, confirmedData);
  } catch(e){ showToast('確定の保存に失敗しました: '+e.message,'error'); return; }
  showToast(year+'年'+month+'月分の給与を確定しました');
  loadPayrollSummary();
}

// 給与確定解除
async function unconfirmPayroll(){
  var year  = parseInt(document.getElementById('payrollYear').value);
  var month = parseInt(document.getElementById('payrollMonth').value);
  if(!confirmAction(year+'年'+month+'月分の給与確定を解除します。よろしいですか？')) return;
  await DB.deletePayrollConfirmed(year, month);
  showToast('確定を解除しました');
  loadPayrollSummary();
}

function _numFromConfirmed(num, str){
  if(typeof num === 'number') return num;
  var s = String(str||'0'), neg = s.indexOf('-') >= 0;
  var v = parseInt(s.replace(/[^0-9]/g,'')) || 0;
  return neg ? -v : v;
}

function _renderGrandTotal(sumPay, sumDed, sumNet, confirmed){
  document.getElementById('payrollGrandTotal').innerHTML =
    '<span style="margin-right:24px;">支給合計: <strong>'+formatCurrency(sumPay)+'</strong></span>'+
    '<span style="margin-right:24px;">控除合計: <strong>'+formatCurrency(sumDed)+'</strong></span>'+
    '差引支給額合計: <strong style="color:var(--accent);">'+formatCurrency(sumNet)+'</strong>'+
    (confirmed ? '<span style="margin-left:16px;font-size:.75rem;color:#16a34a;">🔒 確定済み</span>' : '');
}

async function loadPayrollSummary(){
  var gen = ++_payrollGen;
  _payrollResults = null;
  var year=parseInt(document.getElementById('payrollYear').value),month=parseInt(document.getElementById('payrollMonth').value);
  var tbody=document.getElementById('payrollTableBody');
  tbody.innerHTML='<tr><td colspan="8" class="empty-cell">読み込み中...</td></tr>';
  document.getElementById('payrollGrandTotal').textContent='';
  var banner = document.getElementById('payrollConfirmedBanner');
  var btnConfirm   = document.getElementById('btnConfirmPayroll');
  var btnUnconfirm = document.getElementById('btnUnconfirmPayroll');

  var confirmed = await DB.getPayrollConfirmed(year, month);
  if(gen !== _payrollGen) return;

  // ---- 確定済み：保存したデータをそのまま表示 ----
  if(confirmed && confirmed.staffData){
    if(banner) banner.style.display='block';
    if(btnConfirm)   btnConfirm.style.display='none';
    if(btnUnconfirm) btnUnconfirm.style.display='inline-flex';
    tbody.innerHTML='';
    var totalPay=0, totalDed=0, totalNet=0;
    var sids = Object.keys(confirmed.staffData).sort(function(a,b){
      var na=parseInt(confirmed.staffData[a].staff_number||9999), nb=parseInt(confirmed.staffData[b].staff_number||9999);
      return na-nb;
    });
    sids.forEach(function(sid){
      var d = confirmed.staffData[sid];
      var tr = document.createElement('tr');
      tr.style.background = '#f0fdf4';
      tr.setAttribute('data-staff-id', sid);
      tr.innerHTML =
        '<td><strong>'+d.name+'</strong></td>'+
        '<td><span class="badge badge-type">'+d.type+'</span></td>'+
        '<td>'+d.workDays+'</td>'+
        '<td>'+d.workTime+'</td>'+
        '<td class="payroll-pay-total">'+d.payTotal+'</td>'+
        '<td class="payroll-ded-total">'+d.dedTotal+'</td>'+
        '<td class="payroll-net-pay"><strong style="color:var(--accent);">'+d.netPay+'</strong></td>'+
        '<td><button class="btn-sm btn-edit" data-sid="'+sid+'" data-year="'+year+'" data-month="'+month+'" onclick="showPayslipFromConfirmed(this)">📄 明細</button></td>';
      tbody.appendChild(tr);
      totalPay += _numFromConfirmed(d.payTotalNum, d.payTotal);
      totalDed += _numFromConfirmed(d.dedTotalNum, d.dedTotal);
      totalNet += _numFromConfirmed(d.netPayNum, d.netPay);
    });
    _renderGrandTotal(totalPay, totalDed, totalNet, true);
    window._confirmedPayroll = { year:year, month:month, data:confirmed };
    return;
  }

  // ---- 未確定：計算して表示 ----
  if(banner) banner.style.display='none';
  if(btnConfirm)   btnConfirm.style.display='inline-flex';
  if(btnUnconfirm) btnUnconfirm.style.display='none';
  _setConfirmBtn('busy');

  var ctx;
  try { ctx = await loadPayrollContext(year, month); }
  catch(e){ tbody.innerHTML='<tr><td colspan="8" class="empty-cell">読み込みに失敗しました: '+e.message+'</td></tr>'; return; }
  if(gen !== _payrollGen) return;

  var list = payrollStaffList(ctx.staff, year, month);
  tbody.innerHTML='';
  if(!list.length) tbody.innerHTML='<tr><td colspan="8" class="empty-cell">対象のスタッフがいません</td></tr>';
  list.forEach(function(staff){
    var sid_ = staff.id;
    var retiredTag = (!staff.is_active && staff.retire_date) ? '<br><span style="font-size:.68rem;color:#dc2626;">退職 '+staff.retire_date+'</span>' : '';
    var tr=document.createElement('tr');
    tr.setAttribute('data-staff-id', sid_);
    tr.innerHTML=
      '<td><strong>'+staff.name+'</strong>'+retiredTag+'</td>'+
      '<td><span class="badge badge-type">'+staffTypeLabel(staff.type)+'</span><div id="pr-wage-'+sid_+'" style="font-size:.7rem;color:var(--text-muted);margin-top:3px;white-space:nowrap;"></div></td>'+
      '<td id="pr-days-'+sid_+'">計算中...</td>'+
      '<td id="pr-time-'+sid_+'" class="payroll-work-time">-</td>'+
      '<td id="pr-pay-'+sid_+'" class="payroll-pay-total">-</td>'+
      '<td id="pr-ded-'+sid_+'" class="payroll-ded-total">-</td>'+
      '<td id="pr-net-'+sid_+'" class="payroll-net-pay"><strong style="color:var(--accent);">-</strong></td>'+
      '<td><button class="btn-sm btn-edit" onclick="showPayslipAndSync(this,\''+sid_+'\','+year+','+month+')">📄 明細</button></td>';
    tbody.appendChild(tr);
  });
  document.getElementById('payrollGrandTotal').textContent='計算中...';

  var results = [], sumPay=0, sumDed=0, sumNet=0, failed=0;
  for(var i=0;i<list.length;i++){
    var d = null;
    try { d = await computeForStaff(ctx, list[i]); } catch(e){ console.warn(e); failed++; }
    if(gen !== _payrollGen) return; // 月が切り替わったら中断
    if(!d){ var el=document.getElementById('pr-days-'+list[i].id); if(el) el.textContent='エラー'; continue; }
    results.push({ staff:list[i], data:d });
    syncPayrollRow(list[i].id, year, month, d.totalPay, d.totalDeduction, d.netPay, d.totalMins, d.workDays, d);
    sumPay += d.totalPay; sumDed += d.totalDeduction; sumNet += d.netPay;
  }
  _renderGrandTotal(sumPay, sumDed, sumNet, false);
  _payrollResults = { year:year, month:month, done: failed===0, ctx:ctx, list:results };
  if(failed===0) _setConfirmBtn('ready');
  else { var b=document.getElementById('btnConfirmPayroll'); if(b){ b.disabled=true; b.textContent='⚠️ 計算エラーあり'; } }
}

// 給与明細を表示
async function showPayslipAndSync(btn, staffId, year, month){
  await showPayslip(staffId, year, month);
}

// 集計行を1人分だけ再計算
async function calcPayslipForSync(staffId, year, month){
  var ctx = await loadPayrollContext(year, month);
  var staff = ctx.staff.find(function(s){ return s.id === staffId; });
  if(!staff) return;
  var d = await computeForStaff(ctx, staff);
  syncPayrollRow(staffId, year, month, d.totalPay, d.totalDeduction, d.netPay, d.totalMins, d.workDays, d);
  return d;
}

// 集計行を更新
function syncPayrollRow(staffId, year, month, payTotal, dedTotal, netPay, totalMins, workDays, d){
  var daysEl = document.getElementById('pr-days-'+staffId);
  if(!daysEl) return;
  if(workDays!==undefined) daysEl.textContent = workDays+'日';
  var wEl = document.getElementById('pr-wage-'+staffId);
  if(wEl && d){
    var _me = monthEndStr(year, month);
    if(d.staff.type==='hourly'){
      var _ws = {}; d.dayRows.forEach(function(x){ if(x.wage) _ws[x.wage]=true; });
      var _wl = Object.keys(_ws).map(Number).sort(function(a,b){return a-b;});
      wEl.textContent = '時給 ' + (_wl.length>1 ? _wl.map(formatCurrency).join('→') : formatCurrency(_wl[0] || d.wageUsed));
    } else if(d.staff.type!=='officer' || d.staff.monthly_salary){
      wEl.textContent = '月給 ' + formatCurrency(d.grossPay);
    }
    // この月より後に変更予定があれば表示
    var _fld = d.staff.type==='hourly' ? 'wage' : 'monthly_salary';
    var _nx = (d.staff.pay_history||[]).filter(function(e){ return e[_fld]!=null && e.from > _me; }).sort(function(a,b){ return a.from<b.from?-1:1; })[0];
    if(_nx) wEl.innerHTML += '<br><span style="color:#d97706;">→ '+formatCurrency(_nx[_fld])+'は'+Number(_nx.from.slice(5,7))+'月勤務分から</span>';
  }
  if(totalMins!==undefined){
    var tEl = document.getElementById('pr-time-'+staffId);
    tEl.innerHTML = formatWorkTime(totalMins) + manualTimeNote(d);
  }
  document.getElementById('pr-pay-'+staffId).textContent = formatCurrency(payTotal);
  document.getElementById('pr-ded-'+staffId).textContent = formatCurrency(dedTotal);
  document.getElementById('pr-net-'+staffId).innerHTML = '<strong style="color:var(--accent);">'+formatCurrency(netPay)+'</strong>';
}

// 月次入力の時間で打刻の合計を上書きしている時の注記
function manualTimeNote(d){
  if(!d) return '';
  var lv = '';
  if(d.leaveMins > 0){
    lv = d.leaveAuto
      ? '<div style="font-size:.68rem;margin-top:2px;color:var(--success);font-weight:700;">🌿 有休 '+d.leaveDays+'日（手当 '+formatCurrency(d.leavePay)+(d.leaveAvg?'・平均賃金':'')+'）</div>'
      : '';
  }
  return _manualTimeNote(d) + lv;
}
function _manualTimeNote(d){
  if(!d || d.manualMins === null || d.manualMins === undefined) return '';
  var same = d.manualMins === d.clockedMins;
  return '<div style="font-size:.68rem;line-height:1.4;margin-top:2px;color:'+(same?'var(--text-muted)':'#d97706')+';font-weight:700;">'+
    '📝 月次入力の時間'+(same?'':'<br>（打刻の合計 '+formatWorkTime(d.clockedMins)+'）')+'</div>';
}

// 確定済みの明細（確定時点のもの）を表示
function showConfirmedPayslip(staffId, year, month){
  var c = window._confirmedPayroll;
  var d = (c && c.year===year && c.month===month && c.data.staffData) ? c.data.staffData[staffId] : null;
  if(!d || !d.html){
    showToast('この確定データには明細が保存されていません（旧形式）。現在のデータで計算して表示します','error');
    showPayslip(staffId, year, month, { fromConfirmed:true });
    return;
  }
  var note = '<div style="margin:0 0 10px;padding:8px 12px;background:#f0fdf4;border:1px solid #16a34a;border-radius:8px;font-size:.8rem;color:#166534;font-weight:700;" class="ps-confirmed-note">🔒 確定時点（'+(c.data.confirmed_at||'').slice(0,10)+'）の明細です</div>';
  document.getElementById('payslipNew').innerHTML = note + d.html;
  document.getElementById('payslipOld').innerHTML = d.oldHtml || '';
  document.getElementById('payslipWorkDaysBar').style.display='none';
  switchPayslip('new');
  openModal('payslipModal');
}

// ============================================================
// 給与明細HTMLの組み立て
// ============================================================
function buildPayslipHtml(d, settings){
  settings = settings || {};
  var staff = d.staff, year = d.year, month = d.month;
  var fsMap = {small:'0.72rem', medium:'0.82rem', large:'0.92rem'};
  var colorMap = {
    blue: {header:'#dde4f0', total:'#1a3a6b', totalBg:'#eef2fa'},
    green:{header:'#d4edda', total:'#155724', totalBg:'#e8f5e9'},
    gray: {header:'#e8e8e8', total:'#333',    totalBg:'#f5f5f5'},
    mono: {header:'#ccc',    total:'#000',    totalBg:'#eee'}
  };
  var clr = colorMap[settings.color||'blue'] || colorMap.blue;
  var fs  = fsMap[settings.font_size||'medium'] || fsMap.medium;

  // 打刻明細
  var detailRows = '';
  if(staff.type === 'hourly'){
    if(d.manualMins !== null){
      detailRows = '<tr><td colspan="8" style="text-align:center;color:var(--accent);">月次入力：'+formatWorkTime(d.totalMins)+'（打刻の合計 '+formatWorkTime(d.clockedMins)+' を上書き）</td></tr>';
    } else {
      d.dayRows.forEach(function(x){
        var r = x.record;
        detailRows += '<tr><td>'+formatDateJP(r.date)+'</td><td>'+(r.clock_in_actual||'-')+'</td><td>'+(r.clock_out_actual||'-')+'</td><td>'+(r.clock_in_calc||'-')+'</td><td>'+(r.clock_out_calc||'-')+'</td><td>'+formatWorkTime(x.mins)+'</td><td>'+(r.is_special_day?'⭐':'')+' '+formatCurrency(x.wage)+'</td><td>'+formatCurrency(x.daily)+'</td></tr>';
      });
    }
  } else {
    detailRows = '<tr><td colspan="8" style="text-align:center;">月額固定給: '+formatCurrency(d.grossPay)+'</td></tr>';
  }

  var html = '<div class="ps-wrap" style="font-size:'+fs+'">';
  html += '<div class="ps-company">'+(settings.company||'合同会社エニクック')+'</div>';
  // 給与明細は翌月分（例：6月勤務→7月分）
  var payYear  = month === 12 ? year + 1 : year;
  var payMonth = month === 12 ? 1 : month + 1;
  html += '<div class="ps-title">' + payYear + '年' + payMonth + '月分　給与明細書</div>';
  html += '<div class="ps-meta"><div class="ps-meta-left">';
  html += '<span class="ps-emp">（' + (staff.staff_number||'-') + '）' + staff.name + '　様</span>';
  html += '</div><div class="ps-meta-right">支給日：令和' + (payYear-2018) + '年' + payMonth + '月'+(settings.pay_day||10)+'日</div></div>';
  html += '<table class="ps-table">';
  html += '<style>.ps-section-header th{background:'+clr.header+'!important;}.ps-total-label{color:'+clr.total+'!important;}.ps-total-val{color:'+clr.total+'!important;background:'+clr.totalBg+'!important;}.ps-total-row td{border-top:2px solid '+clr.total+'!important;}</style>';
  html += '<tr class="ps-section-header"><th colspan="2">勤　怠</th><th colspan="2">支　給</th><th colspan="2">控　除</th><th colspan="2">その他</th></tr>';

  // 勤怠列
  var att = [['労働日数', d.workDays+'日'], ['勤務時間合計', formatWorkTime(d.totalMins)]];
  d.attItems.forEach(function(i){ att.push([i.name, numFmt(i.amount)]); });
  if(d.monthUsed > 0) att.push(['有休休暇', d.monthUsed+'日']);
  if(d.leaveMins > 0) att.push(['有休時間', formatWorkTime(d.leaveMins)]);
  att.push(['有休残', d.leaveBalance+'日']);
  // 支給列
  var basicPayLabel = d.psType === 'officer' ? '役員報酬' : '基本給';
  var pay = [[basicPayLabel, numFmt(d.grossPay)]];
  pay.push(['非課税通勤費', numFmt(d.commute.taxFree)]);
  // パート・時給のみ：基本給の上に時給を表示（月の途中で変わった時は 1,070→1,130）
  if(staff.type === 'hourly'){
    var _wset = {};
    if(d.manualMins === null) d.dayRows.forEach(function(x){ if(x.wage) _wset[x.wage] = true; });
    var _wl = Object.keys(_wset).map(Number).sort(function(a,b){ return a-b; });
    if(!_wl.length) _wl = [d.wageUsed || staff.wage || 0];
    pay.unshift(['時給', _wl.map(numFmt).join('→')]);
  }
  if(d.contributionBonus > 0) pay.push(['貢献手当', numFmt(d.contributionBonus)]);
  if(d.commute.taxable > 0) pay.push(['課税通勤費', numFmt(d.commute.taxable)]);
  d.payItems.forEach(function(i){ pay.push([i.name, i.calc_add==='sub' ? '▲ '+numFmt(i.amount) : numFmt(i.amount)]); });
  // 有休手当は手当（食事手当など）の下に表示
  if(d.leavePay > 0) pay.push(['有休手当', numFmt(d.leavePay)]);
  // 控除列
  var ded = [
    ['健康保険料', numFmt(d.health)],
    ['介護保険料', d.nursingCare>0 ? numFmt(d.nursingCare) : '―'],
    ['厚生年金保険', numFmt(d.pension)],
    ['子育て支援金', numFmt(d.childSupport)],
    ['所得税', numFmt(d.tax)]
  ];
  if(d.empIns > 0) ded.push(['雇用保険料', numFmt(d.empIns)]);
  d.dedItems.forEach(function(i){ ded.push([i.name, numFmt(i.amount)]); });
  // その他列
  var oth = [['年末調整還付','0'],['年末調整徴収','0']];
  d.otherItems.forEach(function(i){ oth.push([i.name, numFmt(i.amount)]); });

  var maxRows = Math.max(att.length, pay.length, ded.length, oth.length);
  for(var ri=0; ri<maxRows; ri++){
    var a=att[ri]||['',''], p=pay[ri]||['',''], q=ded[ri]||['',''], o=oth[ri]||['',''];
    html += '<tr class="ps-row">'+
      '<td class="ps-label">'+a[0]+'</td><td class="ps-val">'+a[1]+'</td>'+
      '<td class="ps-label">'+p[0]+'</td><td class="ps-val">'+p[1]+'</td>'+
      '<td class="ps-label">'+q[0]+'</td><td class="ps-val">'+q[1]+'</td>'+
      '<td class="ps-label">'+o[0]+'</td><td class="ps-val">'+o[1]+'</td></tr>';
  }
  var sm = 'font-size:.7rem;';
  html += '<tr class="ps-subtotal-row" style="background:#fafafa;">';
  html += '<td class="ps-label" style="'+sm+'">扶養人数</td><td class="ps-val" style="'+sm+'">' + (staff.dependents||0) + '人</td>';
  html += '<td class="ps-label" style="'+sm+'color:#555;">課税額</td><td class="ps-val" style="'+sm+'">' + numFmt(d.taxablePay) + '</td>';
  html += '<td class="ps-label" style="'+sm+'color:#555;">社会保険計</td><td class="ps-val" style="'+sm+'">' + numFmt(d.socialIns) + '</td>';
  html += '<td class="ps-label" style="'+sm+'">税額表</td><td class="ps-val" style="'+sm+'">' + (staff.tax_type==='otsu'?'乙欄':'甲欄') + '</td></tr>';
  html += '<tr class="ps-subtotal-row" style="background:#fafafa;">';
  html += '<td class="ps-label" style="'+sm+'"></td><td class="ps-val" style="'+sm+'"></td>';
  html += '<td class="ps-label" style="'+sm+'color:#555;">非課税額</td><td class="ps-val" style="'+sm+'">' + numFmt(d.nontaxablePay) + '</td>';
  html += '<td class="ps-label" style="'+sm+'"></td><td class="ps-val" style="'+sm+'"></td>';
  html += '<td class="ps-label" style="'+sm+'"></td><td class="ps-val" style="'+sm+'"></td></tr>';
  html += '<tr class="ps-total-row"><td class="ps-label">合計</td><td class="ps-val"></td>';
  html += '<td class="ps-label ps-total-label">支給合計</td><td class="ps-val ps-total-val">' + numFmt(d.totalPay) + '</td>';
  html += '<td class="ps-label ps-total-label">控除合計</td><td class="ps-val ps-total-val">' + numFmt(d.totalDeduction) + '</td>';
  html += '<td class="ps-label"></td><td class="ps-val"></td></tr>';
  html += '</table>';

  html += '<div class="ps-bottom">';
  html += '<div class="ps-bottom-block"><div class="ps-bottom-label">支給額合計</div><div class="ps-bottom-val">' + numFmt(d.totalPay) + '</div></div>';
  html += '<div class="ps-bottom-block"><div class="ps-bottom-label">控除合計額</div><div class="ps-bottom-val">' + numFmt(d.totalDeduction) + '</div></div>';
  html += '<div class="ps-bottom-block ps-net"><div class="ps-bottom-label">差引支給額</div><div class="ps-bottom-val ps-net-val">' + numFmt(d.netPay) + '</div></div>';
  html += '</div>';

  var noteText = settings.note || 'いつも有難うございます。';
  if (noteText) html += '<div class="ps-note">' + noteText + '</div>';
  if (d.note) html += '<div class="ps-note" style="margin-top:6px;background:#fff4e6;border-color:#f0a040;">📝 ' + d.note + '</div>';

  var detailTable = '<table class="data-table"><thead><tr><th>日付</th><th>出勤(実)</th><th>退勤(実)</th><th>出勤(計)</th><th>退勤(計)</th><th>出勤時間</th><th>時給</th><th>日給</th></tr></thead><tbody>'+detailRows+'</tbody></table>';
  var showDetail = settings.show_detail || 'collapse';
  if (showDetail !== 'hide' && detailRows) {
    if (showDetail === 'collapse') html += '<details class="ps-detail-toggle"><summary>▼ 打刻明細を表示</summary><div class="table-scroll" style="margin-top:12px;">'+detailTable+'</div></details>';
    else html += '<div class="table-scroll" style="margin-top:16px;">'+detailTable+'</div>';
  }
  html += '</div>';

  // 勤務時間（旧フォーマット）
  var age = calcAge(staff.birthdate), c = d.commute;
  var o = '<div class="payslip">';
  o += '<div class="payslip-header"><h2>給与明細書</h2><p>'+year+'年'+month+'月分</p></div>';
  o += '<div class="payslip-info">';
  o += '<div><strong>氏名:</strong> '+staff.name+'</div>';
  o += (staff.staff_number?'<div><strong>登録番号:</strong> '+staff.staff_number+'</div>':'');
  o += (age!==null?'<div><strong>年齢:</strong> '+age+'歳</div>':'');
  o += '<div><strong>扶養親族:</strong> '+(staff.dependents||0)+'人</div>';
  o += '<div><strong>出勤日数:</strong> '+d.workDays+'日</div>';
  o += (staff.lunch_break?'<div><strong>昼休み:</strong> '+(staff.lunch_start||'12:00')+'〜'+(staff.lunch_end||'13:00')+'（控除あり）</div>':'');
  o += '</div>';
  o += '<div class="table-scroll">'+detailTable+'</div>';
  o += '<div class="payslip-summary">';
  o += '<div class="summary-row"><span>基本給（税引前）</span><strong>'+formatCurrency(d.grossPay)+'</strong></div>';
  o += (d.leavePay>0?'<div class="summary-row"><span>有休手当（'+formatWorkTime(d.leaveMins)+'）</span><span>'+formatCurrency(d.leavePay)+'</span></div>':'');
  o += (c.total>0?'<div class="summary-row"><span>通勤費</span><span>'+formatCurrency(c.total)+'</span></div>':'');
  o += (c.taxable>0?'<div class="summary-row" style="font-size:.8rem;color:#dc2626;"><span>　うち課税分</span><span>'+formatCurrency(c.taxable)+'</span></div>':'');
  o += '<div class="summary-row deduction"><span>源泉徴収税（'+(staff.tax_type==='otsu'?'乙欄':'甲欄・扶養'+(staff.dependents||0)+'人')+'）</span><span>- '+formatCurrency(d.tax)+'</span></div>';
  o += (d.pension>0?'<div class="summary-row deduction"><span>厚生年金保険料</span><span>- '+formatCurrency(d.pension)+'</span></div>':'');
  o += (d.health>0?'<div class="summary-row deduction"><span>健康保険料</span><span>- '+formatCurrency(d.health)+'</span></div>':'');
  o += '<div class="summary-row deduction"><span>介護保険料</span><span>'+(d.nursingCare>0?'- '+formatCurrency(d.nursingCare):'―')+'</span></div>';
  o += (d.childSupport>0?'<div class="summary-row deduction"><span>子ども・子育て支援金</span><span>- '+formatCurrency(d.childSupport)+'</span></div>':'');
  o += (d.empIns>0?'<div class="summary-row deduction"><span>雇用保険料</span><span>- '+formatCurrency(d.empIns)+'</span></div>':'');
  d.dedItems.forEach(function(i){ o += '<div class="summary-row deduction"><span>'+i.name+'</span><span>- '+formatCurrency(i.amount)+'</span></div>'; });
  o += '<div class="summary-row total"><span>差引支給額</span><strong class="net-pay">'+formatCurrency(d.netPay)+'</strong></div>';
  o += '</div></div>';
  return { html: html, oldHtml: o };
}

async function showPayslip(staffId, year, month, opts){
  try {
    var ctx = await loadPayrollContext(year, month);
    var staff = ctx.staff.find(function(s){ return s.id === staffId; });
    if(!staff) return;
    var d = await computeForStaff(ctx, staff);
    var built = buildPayslipHtml(d, ctx.settings);
    document.getElementById('payslipNew').innerHTML = built.html;
    document.getElementById('payslipOld').innerHTML = built.oldHtml;

    // 役員：出勤日数入力欄（確定済みの月は出さない）
    var wdBar = document.getElementById('payslipWorkDaysBar');
    if (d.psType === 'officer' && !(opts && opts.fromConfirmed)) {
      wdBar.style.display = 'flex';
      var inp = document.getElementById('payslipWorkDaysInput');
      inp.value = d.workDays || '';
      inp.dataset.staffId = staffId; inp.dataset.year = year; inp.dataset.month = month;
      document.getElementById('payslipWorkDaysHint').textContent = '（現在：' + d.workDays + '日）';
    } else {
      wdBar.style.display = 'none';
    }
    switchPayslip('new');
    openModal('payslipModal');
    syncPayrollRow(staffId, year, month, d.totalPay, d.totalDeduction, d.netPay, d.totalMins, d.workDays, d);
    // 集計の計算結果も最新に置き換える（確定時にこの値を使う）
    var pr = _payrollResults;
    if(pr && pr.year===year && pr.month===month){
      pr.list.forEach(function(it){ if(it.staff.id===staffId){ it.staff = staff; it.data = d; } });
    }
  } catch(e) { console.error('showPayslip error:', e); showToast('給与明細の表示でエラーが発生しました: '+e.message,'error'); }
}

function numFmt(n){ return Number(n||0).toLocaleString(); }

// 給与明細の出勤日数を適用して再表示
async function applyPayslipWorkDays() {
  var input   = document.getElementById('payslipWorkDaysInput');
  var days    = parseInt(input.value);
  var staffId = input.dataset.staffId;
  var year    = parseInt(input.dataset.year);
  var month   = parseInt(input.dataset.month);
  if (isNaN(days) || days < 0 || days > 31) { showToast('正しい日数を入力してください','error'); return; }
  // 月次入力に保存
  var existing = await getMonthlyInput(year, month, staffId);
  await saveMonthlyInputData(year, month, staffId, Object.assign({}, existing, { work_days: days }));
  showToast('出勤日数を保存しました');
  document.getElementById('payslipWorkDaysHint').textContent = '（現在：' + days + '日）';
  // 給与明細を再表示
  await showPayslip(staffId, year, month);
}
function switchPayslip(mode) {
  var isNew = mode === 'new';
  document.getElementById('payslipNew').style.display = isNew ? 'block' : 'none';
  document.getElementById('payslipOld').style.display = isNew ? 'none' : 'block';
  document.getElementById('btnPayslipNew').style.background = isNew ? 'var(--accent)' : 'var(--surface2)';
  document.getElementById('btnPayslipNew').style.color = isNew ? '#fff' : 'var(--text)';
  document.getElementById('btnPayslipOld').style.background = isNew ? 'var(--surface2)' : 'var(--accent)';
  document.getElementById('btnPayslipOld').style.color = isNew ? 'var(--text)' : '#fff';
}
// ============================================================
// 賃金台帳（支給年ごと：1月支給〜12月支給）
//   給与明細は翌月支給（12月勤務 → 1月支給）なので、Y年の台帳は Y-1年12月〜Y年11月の勤務分
// ============================================================
async function openLedgerModal(){
  var now = new Date(), cy = now.getFullYear();
  var ysel = document.getElementById('ledgerYear');
  ysel.innerHTML = '';
  for(var y = cy + 1; y >= 2024; y--){ var o = document.createElement('option'); o.value = y; o.textContent = y + '年（1月〜12月支給分）'; if(y === cy) o.selected = true; ysel.appendChild(o); }
  await refreshLedgerStaffList();
  openModal('ledgerModal');
}
async function refreshLedgerStaffList(){
  var py = parseInt(document.getElementById('ledgerYear').value);
  var staff = (await DB.getStaff()).filter(function(s){
    if(s.type === 'contract') return false;
    for(var k = 0; k < 12; k++){ var w = _ledgerWorkMonth(py, k + 1); if(isEmployedInMonth(s, w.year, w.month)) return true; }
    return false;
  }).sort(function(a,b){ return (parseInt(a.staff_number)||9999) - (parseInt(b.staff_number)||9999); });
  window._ledgerStaff = staff;
  document.getElementById('ledgerStaffList').innerHTML = staff.length ? staff.map(function(s){
    return '<label class="print-staff-item"><input type="checkbox" class="ledger-staff-chk" value="'+s.id+'" checked> '+s.name+(s.is_active?'':'（退職）')+'</label>';
  }).join('') : '<p style="color:var(--text-muted);">この年に在籍したスタッフがいません</p>';
}
function ledgerSelectAll(on){ document.querySelectorAll('.ledger-staff-chk').forEach(function(c){ c.checked = on; }); }
function _ledgerWorkMonth(payYear, payMonth){ return payMonth === 1 ? { year: payYear - 1, month: 12 } : { year: payYear, month: payMonth - 1 }; }

// 1人分・1年分の台帳データ
var _ledgerConfirmedCache = {};
async function buildLedgerFor(staff, payYear){
  var today = todayStr(), cols = [];
  for(var pm = 1; pm <= 12; pm++){
    var w = _ledgerWorkMonth(payYear, pm), col = { payMonth: pm, workYear: w.year, workMonth: w.month, data: null, source: '' };
    cols.push(col);
    if(monthStartStr(w.year, w.month) > today || !isEmployedInMonth(staff, w.year, w.month)) continue;
    var key = w.year + '-' + w.month;
    if(!(key in _ledgerConfirmedCache)) _ledgerConfirmedCache[key] = await DB.getPayrollConfirmed(w.year, w.month);
    var c = _ledgerConfirmedCache[key], cd = c && c.staffData ? c.staffData[staff.id] : null;
    if(c && c.staffData && !cd) continue;          // 確定済みの月に含まれていない人は支給なし
    if(cd && cd.ledger){ col.data = cd.ledger; col.source = 'confirmed'; continue; }
    var ctx = await getPayrollContextCached(w.year, w.month);
    var st = ctx.staff.find(function(x){ return x.id === staff.id; }) || staff;
    var d = await computeForStaff(ctx, st);
    if(!d.totalPay && !d.workDays) continue;
    col.data = ledgerFromPayslip(d);
    col.source = cd ? 'recalc' : 'live';           // 確定済みだが内訳が無い古い確定 → 再計算
  }
  // 賞与（その年に支給したもの）
  var bonuses = (window._ledgerBonuses || []).filter(function(b){ return b.pay_date && Number(b.pay_date.slice(0,4)) === payYear; })
    .sort(function(a,b){ return a.pay_date < b.pay_date ? -1 : 1; });
  bonuses.forEach(function(b){
    var it = b.items && b.items[staff.id];
    if(!it || !it.result || !(it.amount > 0)) return;
    cols.push({ isBonus: true, label: _bonusTitleOf(b), payDate: b.pay_date, data: ledgerFromBonus(Object.assign({ payDate: b.pay_date, amount: it.amount }, it.result), _bonusTitleOf(b)), source: 'bonus' });
  });
  return cols;
}

// 台帳の行の定義を作る（その人の1年分に出てくる項目だけ）
function _ledgerRows(staff, cols){
  var has = function(f){ return cols.some(function(c){ return c.data && f(c.data); }); };
  var names = function(key){ var n = []; cols.forEach(function(c){ if(c.data) c.data[key].forEach(function(i){ if(n.indexOf(i.name) < 0) n.push(i.name); }); }); return n; };
  var tm = function(v){ return v ? formatWorkTime(v) : '0時間'; };
  var R = [];
  R.push({ label:'賃金計算期間', fmt:function(d){ if(d.isBonus) return '支給日 '+Number(d.payDate.slice(5,7))+'/'+Number(d.payDate.slice(8,10)); return Number(d.periodStart.slice(5,7))+'/1〜'+Number(d.periodEnd.slice(5,7))+'/'+Number(d.periodEnd.slice(8,10)); }, noTotal:true, group:'勤怠' });
  R.push({ label:'労働日数', val:function(d){ return d.workDays; }, unit:'日', group:'勤怠' });
  R.push({ label:'労働時間数', val:function(d){ return d.workMins; }, time:true, group:'勤怠' });
  R.push({ label:'時間外労働時間数', val:function(d){ return d.overtimeMins; }, time:true, group:'勤怠' });
  R.push({ label:'休日労働時間数', val:function(d){ return d.holidayMins; }, time:true, group:'勤怠' });
  R.push({ label:'深夜労働時間数', val:function(d){ return d.nightMins; }, time:true, group:'勤怠' });
  R.push({ label:'有休取得日数', val:function(d){ return d.leaveDays; }, unit:'日', group:'勤怠' });
  if(staff.type === 'hourly') R.push({ label:'時給', fmt:function(d){ return (d.wages||[]).map(numFmt).join('→') || '-'; }, noTotal:true, group:'支給' });
  var basic = cols.find(function(c){ return c.data; });
  R.push({ label: basic ? basic.data.basicLabel : '基本給', val:function(d){ return d.grossPay; }, money:true, group:'支給' });
  if(has(function(d){ return d.leavePay; })) R.push({ label:'有休手当', val:function(d){ return d.leavePay; }, money:true, group:'支給' });
  if(has(function(d){ return d.bonusAmount; })) R.push({ label:'賞与', val:function(d){ return d.bonusAmount || 0; }, money:true, group:'支給' });
  R.push({ label:'非課税通勤費', val:function(d){ return d.commuteTaxFree; }, money:true, group:'支給' });
  if(has(function(d){ return d.commuteTaxable; })) R.push({ label:'課税通勤費', val:function(d){ return d.commuteTaxable; }, money:true, group:'支給' });
  if(has(function(d){ return d.contributionBonus; })) R.push({ label:'貢献手当', val:function(d){ return d.contributionBonus; }, money:true, group:'支給' });
  names('payItems').forEach(function(n){ R.push({ label:n, val:function(d){ var i = d.payItems.find(function(x){ return x.name === n; }); return i ? i.amount : 0; }, money:true, group:'支給' }); });
  R.push({ label:'支給合計', val:function(d){ return d.totalPay; }, money:true, strong:true, group:'支給' });
  R.push({ label:'健康保険料', val:function(d){ return d.health; }, money:true, group:'控除' });
  R.push({ label:'介護保険料', val:function(d){ return d.nursingCare; }, money:true, group:'控除' });
  R.push({ label:'厚生年金保険', val:function(d){ return d.pension; }, money:true, group:'控除' });
  R.push({ label:'子育て支援金', val:function(d){ return d.childSupport; }, money:true, group:'控除' });
  R.push({ label:'雇用保険料', val:function(d){ return d.empIns; }, money:true, group:'控除' });
  R.push({ label:'所得税', val:function(d){ return d.tax; }, money:true, group:'控除' });
  names('dedItems').forEach(function(n){ R.push({ label:n, val:function(d){ var i = d.dedItems.find(function(x){ return x.name === n; }); return i ? i.amount : 0; }, money:true, group:'控除' }); });
  R.push({ label:'控除合計', val:function(d){ return d.totalDeduction; }, money:true, strong:true, group:'控除' });
  R.push({ label:'差引支給額', val:function(d){ return d.netPay; }, money:true, strong:true, group:'差引' });
  R.push({ label:'課税支給額', val:function(d){ return d.taxablePay; }, money:true, group:'参考' });
  R.forEach(function(r){
    r.cell = function(d){ if(!d) return ''; if(r.fmt) return r.fmt(d); var v = r.val(d); if(r.time) return tm(v); if(r.money) return (v < 0 ? '▲' : '') + numFmt(Math.abs(v)); return v + (r.unit || ''); };
    r.total = function(){ if(r.noTotal) return ''; var t = 0; cols.forEach(function(c){ if(c.data) t += r.val(c.data) || 0; }); if(r.time) return tm(t); if(r.money) return (t < 0 ? '▲' : '') + numFmt(Math.abs(t)); return (Math.round(t*100)/100) + (r.unit || ''); };
    r.raw = function(d){ if(!d) return ''; if(r.fmt) return r.fmt(d); var v = r.val(d); if(r.time) return (Math.round(v/60*100)/100); return v; };
    r.rawTotal = function(){ if(r.noTotal) return ''; var t = 0; cols.forEach(function(c){ if(c.data) t += r.val(c.data) || 0; }); return r.time ? Math.round(t/60*100)/100 : Math.round(t*100)/100; };
  });
  return R;
}
function _genderLabel(g){ return g === 'male' ? '男' : g === 'female' ? '女' : '（未登録）'; }

function ledgerHtml(staff, payYear, cols, settings){
  var R = _ledgerRows(staff, cols);
  var anyRecalc = cols.some(function(c){ return c.source === 'recalc' || c.source === 'live'; });
  var h = '<div class="ledger-sheet">';
  h += '<div class="ledger-head"><div class="ledger-title">賃 金 台 帳　'+payYear+'年（1月〜12月支給分）</div><div class="ledger-company">'+((settings&&settings.company)||'合同会社エニクック')+'</div></div>';
  h += '<table class="ledger-info"><tr>'+
    '<th>登録番号</th><td>'+(staff.staff_number||'-')+'</td><th>氏名</th><td class="ledger-name">'+staff.name+'</td><th>性別</th><td>'+_genderLabel(staff.gender)+'</td>'+
    '<th>種別</th><td>'+staffTypeLabel(staff.type)+'</td><th>生年月日</th><td>'+(staff.birthdate?_ymdJP(staff.birthdate):'-')+'</td>'+
    '<th>入社日</th><td>'+(staff.hire_date?_ymdJP(staff.hire_date):'-')+'</td>'+(staff.retire_date?'<th>退職日</th><td>'+_ymdJP(staff.retire_date)+'</td>':'')+'</tr></table>';
  h += '<table class="ledger-table"><thead><tr><th class="ledger-label">項目</th>';
  cols.forEach(function(c){
    if(c.isBonus){ h += '<th class="ledger-bonus">'+c.label+'<br><span class="ledger-sub">'+Number(c.payDate.slice(5,7))+'/'+Number(c.payDate.slice(8,10))+'支給</span></th>'; return; }
    h += '<th>'+c.payMonth+'月支給'+(c.source==='recalc'||c.source==='live'?'<span class="ledger-mark">※</span>':'')+'<br><span class="ledger-sub">'+c.workMonth+'月勤務</span></th>'; });
  h += '<th class="ledger-total">合計</th></tr></thead><tbody>';
  var lastGroup = '';
  R.forEach(function(r){
    var cls = (r.strong ? 'ledger-strong ' : '') + (r.group !== lastGroup ? 'ledger-group-start' : '');
    h += '<tr class="'+cls+'"><th class="ledger-label">'+(r.group !== lastGroup ? '<span class="ledger-group">'+r.group+'</span>' : '')+r.label+'</th>';
    cols.forEach(function(c){ h += '<td>'+r.cell(c.data)+'</td>'; });
    h += '<td class="ledger-total">'+r.total()+'</td></tr>';
    lastGroup = r.group;
  });
  h += '</tbody></table>';
  h += '<div class="ledger-foot">時間外労働＝1日8時間を超えた時間、休日労働＝日曜日の勤務時間、深夜労働＝22時〜翌5時の勤務時間（いずれも打刻から計算。月次入力で時間数を入れた月は0）。'+
    (anyRecalc ? '<br>※ 未確定の月、または内訳を保存する前に確定した月です。現在のデータで計算した金額のため、給与確定時の金額と異なる場合があります。' : '')+'</div>';
  h += '</div>';
  return h;
}

function ledgerPrintCss(){
  return '@page{size:A4 landscape;margin:8mm;}' +
    'body{font-family:"Noto Sans JP",sans-serif;color:#222;margin:0;}' +
    '.ledger-sheet{page-break-after:always;break-after:page;}' +
    '.ledger-sheet:last-child{page-break-after:auto;break-after:auto;}' +
    '.ledger-head{display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:4px;}' +
    '.ledger-title{font-size:15px;font-weight:900;letter-spacing:.1em;}' +
    '.ledger-company{font-size:11px;font-weight:700;}' +
    '.ledger-info{border-collapse:collapse;width:100%;margin-bottom:4px;font-size:9.5px;}' +
    '.ledger-info th{background:#eee;border:1px solid #999;padding:2px 4px;font-weight:700;white-space:nowrap;}' +
    '.ledger-info td{border:1px solid #999;padding:2px 6px;white-space:nowrap;}' +
    '.ledger-info .ledger-name{font-weight:900;font-size:11px;}' +
    '.ledger-table{border-collapse:collapse;width:100%;font-size:8.6px;table-layout:fixed;}' +
    '.ledger-table th,.ledger-table td{border:1px solid #aaa;padding:1.6px 3px;}' +
    '.ledger-table thead th{background:#e8e8e8;font-weight:700;text-align:center;line-height:1.2;}' +
    '.ledger-table td{text-align:right;white-space:nowrap;overflow:hidden;}' +
    '.ledger-table .ledger-label{text-align:left;width:92px;background:#f6f6f6;font-weight:700;white-space:nowrap;}' +
    '.ledger-table .ledger-total{background:#f0f0f0;font-weight:700;width:62px;}' +
    '.ledger-group{display:inline-block;font-size:7px;background:#555;color:#fff;border-radius:2px;padding:0 3px;margin-right:3px;}' +
    '.ledger-group-start th,.ledger-group-start td{border-top:1.6px solid #555;}' +
    '.ledger-strong td,.ledger-strong th{font-weight:900;background:#f3f3f3;}' +
    '.ledger-sub{font-weight:400;font-size:7.5px;color:#555;}' +
    '.ledger-mark{color:#c00;}' +
    '.ledger-table thead th.ledger-bonus{background:#fde7d6;}' +
    '.ledger-foot{font-size:7.5px;color:#555;margin-top:3px;line-height:1.5;}';
}

async function _collectLedgers(){
  var py = parseInt(document.getElementById('ledgerYear').value);
  var ids = Array.from(document.querySelectorAll('.ledger-staff-chk:checked')).map(function(c){ return c.value; });
  if(!ids.length){ showToast('スタッフを選んでください','error'); return null; }
  var staff = (window._ledgerStaff||[]).filter(function(s){ return ids.indexOf(s.id) >= 0; });
  _ledgerConfirmedCache = {};
  window._ledgerBonuses = await DB.getBonuses().catch(function(){ return []; });
  var st = document.getElementById('ledgerStatus');
  var out = [];
  for(var i = 0; i < staff.length; i++){
    st.textContent = '作成中... ' + staff[i].name + '（' + (i+1) + '/' + staff.length + '）';
    out.push({ staff: staff[i], cols: await buildLedgerFor(staff[i], py) });
  }
  st.textContent = '';
  return { payYear: py, list: out };
}

async function printLedger(){
  var btn = document.getElementById('btnLedgerPrint'); btn.disabled = true;
  try {
    var r = await _collectLedgers(); if(!r) return;
    var settings = await getPayslipSettings();
    var body = r.list.map(function(x){ return ledgerHtml(x.staff, r.payYear, x.cols, settings); }).join('');
    var w = window.open('', '_blank', 'width=1200,height=800');
    if(!w){ showToast('ポップアップがブロックされました。ブラウザの設定で許可してください','error'); return; }
    w.document.write('<!DOCTYPE html><html><head><meta charset="UTF-8"><title>賃金台帳 '+r.payYear+'年</title>'+
      '<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;700;900&display=swap" rel="stylesheet">'+
      '<style>'+ledgerPrintCss()+'</style></head><body>'+body+'</body></html>');
    w.document.close(); w.focus();
    setTimeout(function(){ w.print(); }, 800);
  } catch(e){ console.error(e); showToast('賃金台帳の作成でエラーが発生しました: '+e.message,'error'); }
  finally { btn.disabled = false; document.getElementById('ledgerStatus').textContent = ''; }
}

async function downloadLedgerCsv(){
  var btn = document.getElementById('btnLedgerCsv'); btn.disabled = true;
  try {
    var r = await _collectLedgers(); if(!r) return;
    var q = function(v){ v = (v === null || v === undefined) ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g,'""') + '"' : v; };
    var lines = [];
    r.list.forEach(function(x, idx){
      var s = x.staff, R = _ledgerRows(s, x.cols);
      if(idx) lines.push('');
      lines.push(['賃金台帳', r.payYear + '年（1月〜12月支給分）'].map(q).join(','));
      lines.push(['登録番号', s.staff_number||'', '氏名', s.name, '性別', _genderLabel(s.gender), '種別', staffTypeLabel(s.type), '入社日', s.hire_date||'', '退職日', s.retire_date||''].map(q).join(','));
      lines.push(['項目'].concat(x.cols.map(function(c){ return c.isBonus ? c.label + '（' + c.payDate + '支給）' : c.payMonth + '月支給（' + c.workMonth + '月勤務）' + (c.source==='recalc'||c.source==='live' ? '※' : ''); }), ['合計']).map(q).join(','));
      R.forEach(function(row){
        lines.push([row.label + (row.time ? '（時間）' : '')].concat(x.cols.map(function(c){ return row.raw(c.data); }), [row.rawTotal()]).map(q).join(','));
      });
    });
    var blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'wage-ledger_' + r.payYear + '.csv';   // 日本語名だと保存名が崩れるブラウザがあるため英数字
    a.style.display = 'none';
    document.body.appendChild(a); a.click();
    setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    showToast('CSVをダウンロードしました');
  } catch(e){ console.error(e); showToast('CSVの作成でエラーが発生しました: '+e.message,'error'); }
  finally { btn.disabled = false; document.getElementById('ledgerStatus').textContent = ''; }
}

// ============================================================
// 賞与
// ============================================================
var _bonusState = null; // { id, payDate, title, staff:[], items:{sid:{amount, override_tax, result}}, prevCache:{} }
function _ymdStr(d){ return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function _defaultBonusTitle(ds){ return '賞与'; }
function _bonusTitleOf(b){ var t = (b && b.title) || '賞与'; return (t === '冬季賞与' || t === '夏季賞与') ? '賞与' : t; }
function _bonusNoteHtml(t){ return String(t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\n/g,'<br>'); }
async function openBonusModal(){
  var list = await DB.getBonuses().catch(function(){ return []; });
  list.sort(function(a,b){ return a.id < b.id ? 1 : -1; });
  window._bonusList = list;
  var sel = document.getElementById('bonusSelect');
  sel.innerHTML = '<option value="">＋ 新しい賞与を作成</option>' + list.map(function(b){ return '<option value="'+b.id+'">'+_ymdJP(b.pay_date)+'支給　'+_bonusTitleOf(b)+'</option>'; }).join('');
  sel.value = '';
  openModal('bonusModal');
  await loadBonusForm('');
}
async function loadBonusForm(id){
  var b = id ? (window._bonusList||[]).find(function(x){ return x.id === id; }) : null;
  var pd = b ? b.pay_date : (function(){ var t = new Date(); var d = new Date(t.getFullYear(), t.getMonth(), 10); if(d < t) d = new Date(t.getFullYear(), t.getMonth()+1, 10); return _ymdStr(d); })();
  document.getElementById('bonusPayDate').value = pd;
  document.getElementById('bonusTitle').value = b ? _bonusTitleOf(b) : _defaultBonusTitle(pd);
  var ps = await getPayslipSettings().catch(function(){ return {}; });
  document.getElementById('bonusNote').value = (b && b.note != null) ? b.note : ((ps && ps.note) || 'いつも有難うございます。');
  document.getElementById('btnBonusDelete').style.display = b ? 'inline-flex' : 'none';
  _bonusState = { id: id || null, items: JSON.parse(JSON.stringify((b && b.items) || {})), prevCache: {} };
  await rebuildBonusTable();
}
async function onBonusDateChange(){
  var pd = document.getElementById('bonusPayDate').value;
  if(!_bonusState.id) document.getElementById('bonusTitle').value = _defaultBonusTitle(pd || todayStr());
  _bonusState.prevCache = {};
  await rebuildBonusTable();
}
async function rebuildBonusTable(){
  var pd = document.getElementById('bonusPayDate').value;
  var tb = document.getElementById('bonusTableBody');
  if(!pd){ tb.innerHTML = '<tr><td colspan="8" class="empty-cell">支給日を入力してください</td></tr>'; return; }
  var py = Number(pd.slice(0,4)), pm = Number(pd.slice(5,7));
  var staff = (await DB.getStaff()).filter(function(s){ return s.type !== 'contract' && (isEmployedInMonth(s, py, pm) || _bonusState.items[s.id]); })
    .sort(function(a,b){ return (parseInt(a.staff_number)||9999) - (parseInt(b.staff_number)||9999); });
  _bonusState.staff = staff;
  tb.innerHTML = staff.map(function(s){
    var it = _bonusState.items[s.id] || {};
    return '<tr data-sid="'+s.id+'"><td><strong>'+s.name+'</strong><div style="font-size:.68rem;color:var(--text-muted);">'+staffTypeLabel(s.type)+'・'+(s.tax_type==='otsu'?'乙欄':'甲欄 扶養'+(s.dependents||0)+'人')+'</div></td>'+
      '<td><input type="number" class="bonus-amount" data-sid="'+s.id+'" min="0" step="1000" value="'+(it.amount||'')+'" placeholder="0" oninput="scheduleBonusCalc()" style="width:120px;text-align:right;"></td>'+
      '<td><input type="number" class="bonus-tax" data-sid="'+s.id+'" min="0" value="'+(it.override_tax!=null?it.override_tax:'')+'" placeholder="自動" oninput="scheduleBonusCalc()" style="width:90px;text-align:right;"></td>'+
      '<td id="bz-soc-'+s.id+'" style="text-align:right;">-</td><td id="bz-tax-'+s.id+'" style="text-align:right;">-</td><td id="bz-net-'+s.id+'" style="text-align:right;font-weight:900;color:var(--accent);">-</td>'+
      '<td><textarea class="bonus-note" data-sid="'+s.id+'" rows="1" placeholder="個別の備考" style="width:170px;min-height:34px;font-size:.78rem;padding:6px 8px;border:1.5px solid var(--border);border-radius:10px;resize:vertical;">'+_bonusNoteHtml(it.note||'').replace(/<br>/g,'\n')+'</textarea></td>'+
      '<td><button class="btn-sm btn-edit" onclick="showBonusSlip(\''+s.id+'\')">📄</button></td></tr>';
  }).join('') || '<tr><td colspan="8" class="empty-cell">対象のスタッフがいません</td></tr>';
  await calcBonusAll();
}
var _bonusCalcTimer = null;
function scheduleBonusCalc(){ clearTimeout(_bonusCalcTimer); _bonusCalcTimer = setTimeout(calcBonusAll, 400); }
// 前月（賞与を支給する月の前月）に支払った給与の、社会保険料等控除後の金額
async function bonusPrevNet(staff, payDate){
  if(staff.id in _bonusState.prevCache) return _bonusState.prevCache[staff.id];
  var py = Number(payDate.slice(0,4)), pm = Number(payDate.slice(5,7)), wy = py, wm = pm - 2;
  while(wm <= 0){ wm += 12; wy--; }
  var v = 0, src = '';
  try {
    var c = await DB.getPayrollConfirmed(wy, wm), cd = c && c.staffData ? c.staffData[staff.id] : null;
    if(cd && cd.ledger){ v = cd.ledger.taxablePay - cd.ledger.socialIns; src = 'confirmed'; }
    else if(isEmployedInMonth(staff, wy, wm)){
      var ctx = await getPayrollContextCached(wy, wm);
      var st = ctx.staff.find(function(x){ return x.id === staff.id; }) || staff;
      var d = await computeForStaff(ctx, st);
      v = d.taxablePay - d.socialIns; src = 'calc';
    }
  } catch(e){ console.warn('前月給与の取得に失敗', e); }
  var r = { net: Math.max(0, v), workYear: wy, workMonth: wm, src: src };
  _bonusState.prevCache[staff.id] = r;
  return r;
}
// 同じ年度（4月〜翌3月）に支給済みの標準賞与額（健康保険の年間上限573万円の判定用）
function bonusYtdHealthStd(staffId, payDate){
  var py = Number(payDate.slice(0,4)), pm = Number(payDate.slice(5,7)), fy = pm >= 4 ? py : py - 1;
  var from = fy + '-04-01';
  return (window._bonusList||[]).filter(function(b){ return b.id !== _bonusState.id && b.pay_date >= from && b.pay_date < payDate; })
    .reduce(function(sum, b){ var it = b.items && b.items[staffId]; return sum + (it && it.result ? (it.result.healthStd||0) : 0); }, 0);
}
async function calcBonusAll(){
  var pd = document.getElementById('bonusPayDate').value;
  if(!pd || !_bonusState.staff) return;
  var py = Number(pd.slice(0,4)), pm = Number(pd.slice(5,7));
  var ctx = await getPayrollContextCached(py, pm);
  var sum = { amount:0, soc:0, tax:0, net:0, n:0 };
  for(var i = 0; i < _bonusState.staff.length; i++){
    var s = _bonusState.staff[i];
    var amtEl = document.querySelector('.bonus-amount[data-sid="'+s.id+'"]'), taxEl = document.querySelector('.bonus-tax[data-sid="'+s.id+'"]');
    if(!amtEl) continue;
    var amount = parseInt(amtEl.value) || 0, ov = taxEl.value === '' ? null : parseInt(taxEl.value);
    if(!(amount > 0)){
      delete _bonusState.items[s.id];
      ['soc','tax','net'].forEach(function(k){ document.getElementById('bz-'+k+'-'+s.id).textContent = '-'; });
      continue;
    }
    var st = ctx.staff.find(function(x){ return x.id === s.id; }) || s;
    var prev = await bonusPrevNet(st, pd);
    var r = computeBonusData({ staff: st, amount: amount, payDate: pd, prevNet: prev.net, ytdHealthStd: bonusYtdHealthStd(s.id, pd),
      tables: ctx.tables, taxKou: ctx.taxKou, taxOtsu: ctx.taxOtsu, overrideTax: ov });
    var res = Object.assign({}, r); delete res.staff;
    res.prevWorkYear = prev.workYear; res.prevWorkMonth = prev.workMonth;
    var noteEl = document.querySelector('.bonus-note[data-sid="'+s.id+'"]');
    _bonusState.items[s.id] = { amount: amount, override_tax: ov, note: noteEl ? noteEl.value : '', result: res, name: s.name, staff_number: s.staff_number || '' };
    document.getElementById('bz-soc-'+s.id).textContent = formatCurrency(r.socialIns);
    document.getElementById('bz-tax-'+s.id).innerHTML = formatCurrency(r.tax) + '<div style="font-size:.66rem;color:var(--text-muted);">' +
      (r.taxMethod==='rate' ? '算出率 '+r.taxRate.toFixed(3)+'%' : r.taxMethod==='monthly' ? '月額表で計算' : '手入力') + '</div>';
    document.getElementById('bz-net-'+s.id).textContent = formatCurrency(r.netPay);
    sum.amount += amount; sum.soc += r.socialIns; sum.tax += r.tax; sum.net += r.netPay; sum.n++;
  }
  document.getElementById('bonusTotal').innerHTML = sum.n ? (sum.n+'名　支給合計 <strong>'+formatCurrency(sum.amount)+'</strong>　社会保険料 '+formatCurrency(sum.soc)+'　所得税 '+formatCurrency(sum.tax)+'　差引支給額 <strong style="color:var(--accent);">'+formatCurrency(sum.net)+'</strong>') : '賞与額を入力してください';
}
async function saveBonus(){
  var pd = document.getElementById('bonusPayDate').value, title = document.getElementById('bonusTitle').value.trim() || '賞与';
  if(!pd){ showToast('支給日を入力してください','error'); return; }
  await calcBonusAll();
  if(!Object.keys(_bonusState.items).length){ showToast('賞与額を入力してください','error'); return; }
  var exists = (window._bonusList||[]).find(function(b){ return b.id === pd; });
  if(exists && _bonusState.id !== pd && !confirmAction(_ymdJP(pd)+'支給の賞与はすでにあります。上書きしますか？')) return;
  try {
    if(_bonusState.id && _bonusState.id !== pd) await DB.deleteBonus(_bonusState.id);
    await DB.saveBonus(pd, { pay_date: pd, title: title, note: document.getElementById('bonusNote').value, items: _bonusState.items, saved_at: new Date().toISOString() });
  } catch(e){ showToast('保存に失敗しました: '+e.message,'error'); return; }
  showToast('賞与を保存しました');
  var list = await DB.getBonuses().catch(function(){ return []; });
  list.sort(function(a,b){ return a.id < b.id ? 1 : -1; });
  window._bonusList = list; _bonusState.id = pd;
  var sel = document.getElementById('bonusSelect');
  sel.innerHTML = '<option value="">＋ 新しい賞与を作成</option>' + list.map(function(b){ return '<option value="'+b.id+'">'+_ymdJP(b.pay_date)+'支給　'+_bonusTitleOf(b)+'</option>'; }).join('');
  sel.value = pd;
  document.getElementById('btnBonusDelete').style.display = 'inline-flex';
}
async function deleteBonus(){
  if(!_bonusState.id) return;
  if(!confirmAction(_ymdJP(_bonusState.id)+'支給の賞与を削除します。よろしいですか？')) return;
  await DB.deleteBonus(_bonusState.id);
  showToast('削除しました');
  await openBonusModal();
}
// 賞与明細書
function buildBonusSlipHtml(staff, item, title, settings){
  var r = item.result, pd = r.payDate, py = Number(pd.slice(0,4)), pm = Number(pd.slice(5,7)), pdd = Number(pd.slice(8,10));
  var h = '<div class="ps-wrap">';
  h += '<div class="ps-company">'+((settings&&settings.company)||'合同会社エニクック')+'</div>';
  h += '<div class="ps-title">'+py+'年　'+(title||'賞与')+'明細書</div>';
  h += '<div class="ps-meta"><div class="ps-meta-left"><span class="ps-emp">（'+(staff.staff_number||'-')+'）'+staff.name+'　様</span></div>'+
       '<div class="ps-meta-right">支給日：令和'+(py-2018)+'年'+pm+'月'+pdd+'日</div></div>';
  h += '<table class="ps-table"><tr class="ps-section-header"><th colspan="2">支　給</th><th colspan="2">控　除</th><th colspan="2">その他</th></tr>';
  var pay = [['賞与', numFmt(r.amount)]];
  var ded = [['健康保険料', numFmt(r.health)], ['介護保険料', r.nursingCare>0?numFmt(r.nursingCare):'―'], ['厚生年金保険', numFmt(r.pension)], ['子育て支援金', numFmt(r.childSupport)], ['雇用保険料', numFmt(r.empIns)], ['所得税', numFmt(r.tax)]];
  var oth = [['標準賞与額', numFmt(r.stdBonus)], ['社会保険計', numFmt(r.socialIns)], ['課税対象額', numFmt(r.taxBase)],
             ['税額表', (r.taxType==='otsu'?'乙欄':'甲欄')], ['扶養人数', (r.dependents||0)+'人'], ['算出率', r.taxMethod==='rate' ? r.taxRate.toFixed(3)+'%' : r.taxMethod==='monthly' ? '月額表' : '-']];
  for(var i = 0; i < 6; i++){
    var a = pay[i]||['',''], b = ded[i]||['',''], c = oth[i]||['',''];
    h += '<tr class="ps-row"><td class="ps-label">'+a[0]+'</td><td class="ps-val">'+a[1]+'</td><td class="ps-label">'+b[0]+'</td><td class="ps-val">'+b[1]+'</td><td class="ps-label" style="font-size:.72rem;">'+c[0]+'</td><td class="ps-val" style="font-size:.72rem;">'+c[1]+'</td></tr>';
  }
  h += '<tr class="ps-total-row"><td class="ps-label ps-total-label">支給合計</td><td class="ps-val ps-total-val">'+numFmt(r.amount)+'</td><td class="ps-label ps-total-label">控除合計</td><td class="ps-val ps-total-val">'+numFmt(r.totalDeduction)+'</td><td class="ps-label"></td><td class="ps-val"></td></tr></table>';
  h += '<div class="ps-bottom"><div class="ps-bottom-block"><div class="ps-bottom-label">支給額合計</div><div class="ps-bottom-val">'+numFmt(r.amount)+'</div></div>'+
       '<div class="ps-bottom-block"><div class="ps-bottom-label">控除合計額</div><div class="ps-bottom-val">'+numFmt(r.totalDeduction)+'</div></div>'+
       '<div class="ps-bottom-block ps-net"><div class="ps-bottom-label">差引支給額</div><div class="ps-bottom-val ps-net-val">'+numFmt(r.netPay)+'</div></div></div>';
  var note = (settings && settings.bonusNote != null) ? settings.bonusNote : ((settings && settings.note) || 'いつも有難うございます。');
  var notes = [String(note).trim(), String(item.note || '').trim()].filter(function(x){ return x; });
  if(notes.length) h += '<div class="ps-note">'+notes.map(_bonusNoteHtml).join('<br>')+'</div>';
  h += '</div>';
  return h;
}
async function _bonusSlipList(onlyId){
  await calcBonusAll();
  var settings = Object.assign({}, await getPayslipSettings(), { bonusNote: document.getElementById('bonusNote').value }), title = document.getElementById('bonusTitle').value.trim() || '賞与';
  return (_bonusState.staff||[]).filter(function(s){ return _bonusState.items[s.id] && (!onlyId || s.id === onlyId); })
    .map(function(s){ return buildBonusSlipHtml(s, _bonusState.items[s.id], title, settings); });
}
async function showBonusSlip(staffId){
  var list = await _bonusSlipList(staffId);
  if(!list.length){ showToast('賞与額を入力してください','error'); return; }
  document.getElementById('payslipNew').innerHTML = list[0];
  document.getElementById('payslipOld').innerHTML = '';
  document.getElementById('payslipWorkDaysBar').style.display = 'none';
  switchPayslip('new');
  openModal('payslipModal');
}
async function printBonusSlips(perPage){
  var list = await _bonusSlipList(null);
  openPayslipPrint(list, perPage, (document.getElementById('bonusTitle').value || '賞与') + '明細書');
}

// 給与明細の印刷用スタイル
function payslipPrintCss(){
  return ''+
    'body{font-family:"Noto Sans JP",sans-serif;font-size:0.82rem;color:#222;margin:16px;padding:0;background:#fff;}' +
    '.ps-wrap{max-width:760px;margin:0 auto;}' +
    '.ps-company{font-size:.9rem;font-weight:700;text-align:right;margin-bottom:4px;}' +
    '.ps-title{font-size:1.1rem;font-weight:900;text-align:center;margin-bottom:10px;letter-spacing:.05em;}' +
    '.ps-meta{display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:10px;padding-bottom:6px;border-bottom:2px solid #222;}' +
    '.ps-emp{font-size:1rem;font-weight:700;}' +
    '.ps-meta-right{font-size:.82rem;color:#555;}' +
    '.ps-table{width:100%;border-collapse:collapse;margin-bottom:0;}' +
    '.ps-table th,.ps-table td{border:1px solid #999;padding:5px 6px;font-size:.78rem;}' +
    '.ps-section-header th{background:#e8e8e8;font-weight:700;text-align:center;font-size:.8rem;padding:6px;}' +
    '.ps-label{background:#f5f5f5;color:#444;width:10%;white-space:nowrap;}' +
    '.ps-val{text-align:right;font-weight:600;width:12%;padding-right:8px;}' +
    '.ps-total-label{background:#dde4f0;font-weight:700;color:#1a3a6b;}' +
    '.ps-total-val{background:#eef2fa;font-weight:700;color:#1a3a6b;font-size:.88rem;}' +
    '.ps-total-row td{border-top:2px solid #666;}' +
    '.ps-bottom{display:flex;border:1px solid #999;border-top:none;}' +
    '.ps-bottom-block{flex:1;border-right:1px solid #999;padding:0;}' +
    '.ps-bottom-block:last-child{border-right:none;}' +
    '.ps-bottom-label{background:#e8e8e8;font-weight:900;text-align:center;font-size:.82rem;padding:5px;border-bottom:1px solid #999;}' +
    '.ps-bottom-val{text-align:right;font-weight:600;padding:6px 10px;font-size:.88rem;}' +
    '.ps-net{background:#fef9e7;}' +
    '.ps-net-val{font-size:1.1rem;font-weight:900;color:#c0392b;}' +
    '.ps-footer{display:flex;border:1px solid #999;border-top:none;}' +
    '.ps-footer-item{flex:1;border-right:1px solid #999;padding:5px 8px;font-size:.75rem;color:#666;}' +
    '.ps-footer-item:last-child{border-right:none;}' +
    '.ps-note{font-size:.75rem;color:#555;margin-top:8px;padding:6px 10px;background:#fffbe6;border:1px solid #f0d060;border-radius:4px;}' +
    '.ps-detail-toggle{display:none;}' +
    '.ps-work-total{margin-top:10px;padding:8px 12px;background:#f0f8ff;border:1.5px solid #bfdbfe;border-radius:8px;}' +
    '.summary-row{display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #eee;}' +
    '.summary-row.deduction span:last-child{color:#dc2626;}' +
    '.summary-row.total{font-weight:900;font-size:1.1rem;border-top:2px solid #222;margin-top:8px;}' +
    '.payslip{max-width:760px;margin:0 auto;}' +
    '.payslip-header{text-align:center;margin-bottom:16px;}' +
    '.payslip-info{display:flex;flex-wrap:wrap;gap:8px 20px;margin-bottom:16px;font-size:.82rem;}' +
    '.payslip-summary{margin-top:16px;border:1px solid #ddd;border-radius:8px;padding:16px;}' +
    
    /* 用紙の余白は0にして、紙の大きさ（210×297mm）にぴったり合わせる */
    '@page{size:A4 portrait;margin:0;}' +
    'html,body{margin:0;padding:0;}' +
    '.print-sheet{width:210mm;height:297mm;box-sizing:border-box;overflow:hidden;page-break-after:always;break-after:page;}' +
    '.print-sheet:last-child{page-break-after:auto;break-after:auto;}' +
    '.print-sheet:not(.two){padding:10mm 12mm;}' +
    /* 1枚に2名：用紙をちょうど半分（148.5mm）ずつに分け、上下とも同じ余白・同じ大きさ。区切り線なし */
    '.print-sheet.two .print-slot{height:148.5mm;box-sizing:border-box;padding:9mm 12mm;overflow:hidden;}' +
    '.print-sheet.two .ps-wrap{font-size:.72rem !important;max-width:100%;}' +
    '.print-sheet.two .ps-title{font-size:.95rem;margin-bottom:5px;}' +
    '.print-sheet.two .ps-meta{margin-bottom:5px;padding-bottom:3px;}' +
    '.print-sheet.two .ps-table th,.print-sheet.two .ps-table td{padding:2.5px 5px;font-size:.68rem;}' +
    '.print-sheet.two .ps-bottom-label{padding:3px;font-size:.72rem;}' +
    '.print-sheet.two .ps-bottom-val{padding:3px 8px;font-size:.8rem;}' +
    '.print-sheet.two .ps-net-val{font-size:.95rem;}' +
    '.print-sheet.two .ps-note{margin-top:4px;padding:3px 8px;font-size:.66rem;}' +
    '.print-sheet .table-scroll,.ps-confirmed-note{display:none !important;}' +
    '.print-sheet .ps-val{white-space:nowrap;}' +
    'body{margin:0;}';
}
// 給与明細を印刷用ウィンドウで印刷（perPage：1 または 2）
function openPayslipPrint(htmlList, perPage, title){
  if(!htmlList.length){ showToast('印刷する明細がありません','error'); return; }
  var body = '';
  for(var i=0; i<htmlList.length; i+=perPage){
    body += '<div class="print-sheet'+(perPage===2?' two':'')+'">';
    for(var j=0; j<perPage && i+j<htmlList.length; j++) body += '<div class="print-slot">'+htmlList[i+j]+'</div>';
    body += '</div>';
  }
  var w = window.open('', '_blank', 'width=900,height=700');
  if(!w){ showToast('ポップアップがブロックされました。ブラウザの設定で許可してください','error'); return; }
  w.document.write('<!DOCTYPE html><html><head><meta charset="UTF-8"><title>'+(title||'給与明細書')+'</title>'+
    '<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;700;900&display=swap" rel="stylesheet">'+
    '<style>'+payslipPrintCss()+'</style></head><body>'+body+'</body></html>');
  w.document.close();
  w.focus();
  setTimeout(function(){ w.print(); }, 700);
}

// 明細画面の「印刷」：表示中の1名のみ
function printPayslip(){
  var newEl = document.getElementById('payslipNew');
  var content = newEl.style.display !== 'none' ? newEl.innerHTML : document.getElementById('payslipOld').innerHTML;
  openPayslipPrint([content], 1, '給与明細書');
}

// 集計画面の「明細を印刷」：人を選んで 1枚に2名／1名
async function openPayslipPrintModal(){
  var year  = parseInt(document.getElementById('payrollYear').value);
  var month = parseInt(document.getElementById('payrollMonth').value);
  var items = [];
  var c = window._confirmedPayroll;
  var confirmedBanner = document.getElementById('payrollConfirmedBanner');
  if(confirmedBanner && confirmedBanner.style.display !== 'none' && c && c.year===year && c.month===month){
    var sd = c.data.staffData || {};
    Object.keys(sd).sort(function(a,b){ return (parseInt(sd[a].staff_number)||9999)-(parseInt(sd[b].staff_number)||9999); })
      .forEach(function(sid){ if(sd[sid].html) items.push({ id:sid, name:sd[sid].name, html:sd[sid].html }); });
  } else {
    var pr = _payrollResults;
    if(!pr || !pr.done || pr.year!==year || pr.month!==month){ showToast('計算が終わってから印刷してください','error'); return; }
    pr.list.forEach(function(it){ items.push({ id:it.staff.id, name:it.staff.name, html: buildPayslipHtml(it.data, pr.ctx.settings).html }); });
  }
  if(!items.length){ showToast('印刷できる明細がありません','error'); return; }
  window._printItems = items;
  var box = document.getElementById('printStaffList');
  box.innerHTML = items.map(function(it){
    return '<label class="print-staff-item"><input type="checkbox" class="print-staff-chk" value="'+it.id+'" checked> '+it.name+'</label>';
  }).join('');
  document.getElementById('printModalTitle').textContent = year+'年'+month+'月勤務分の給与明細を印刷';
  updatePrintCount();
  openModal('payslipPrintModal');
}
function printSelectAll(on){
  document.querySelectorAll('.print-staff-chk').forEach(function(c){ c.checked = on; });
  updatePrintCount();
}
function updatePrintCount(){
  var n = document.querySelectorAll('.print-staff-chk:checked').length;
  var per = document.querySelector('input[name="printPerPage"]:checked');
  per = per ? parseInt(per.value) : 2;
  document.getElementById('printCountLabel').textContent = n+'名選択中（用紙 '+Math.ceil(n/per)+'枚）';
}
function doPrintPayslips(){
  var ids = Array.from(document.querySelectorAll('.print-staff-chk:checked')).map(function(c){ return c.value; });
  if(!ids.length){ showToast('印刷する人を選んでください','error'); return; }
  var per = parseInt((document.querySelector('input[name="printPerPage"]:checked')||{}).value) || 2;
  var list = (window._printItems||[]).filter(function(it){ return ids.indexOf(it.id) >= 0; }).map(function(it){ return it.html; });
  openPayslipPrint(list, per, '給与明細書');
  closeModal('payslipPrintModal');
}

var currentTaxType='kou',currentInsuranceType='pension';
var insuranceLabels={pension:'厚生年金',health:'健康保険（介護なし）',health_nursing:'健康保険（介護込み）',child_support:'子ども・子育て支援金'};
async function loadTaxTab(){loadTaxTable('kou');loadInsuranceTable('pension');loadEmpInsRateTable();}
async function loadTaxTable(type){
  currentTaxType=type;
  document.querySelectorAll('.tax-type-btn').forEach(function(b){b.classList.toggle('active',b.dataset.type===type);});
  var rows=await DB.getTaxTable(type),tbody=document.getElementById('taxTableBody');tbody.innerHTML='';
  var sorted=rows.slice().sort(function(a,b){return a.income_from-b.income_from;});
  // 新形式（甲欄・扶養人数別）かどうか判定
  var isNewKou = type==='kou' && sorted.length>0 && sorted[0].dep0!==undefined;
  // ヘッダーを切り替え
  var header=document.getElementById('taxTableHeader');
  if(header){
    if(isNewKou){
      header.innerHTML='<th>以上</th><th>未満</th><th>0人</th><th>1人</th><th>2人</th><th>3人</th><th>4人</th><th>5人</th><th>6人</th><th>7人</th>';
    } else {
      header.innerHTML='<th>月収（以上）</th><th>税額</th><th>操作</th>';
    }
  }
  sorted.forEach(function(r){
    var tr=document.createElement('tr');
    if(isNewKou){
      tr.innerHTML=
        '<td>'+formatCurrency(r.income_from)+'</td>'+
        '<td>'+(r.income_to?formatCurrency(r.income_to):'-')+'</td>'+
        '<td>'+numFmt(r.dep0||0)+'</td>'+
        '<td>'+numFmt(r.dep1||0)+'</td>'+
        '<td>'+numFmt(r.dep2||0)+'</td>'+
        '<td>'+numFmt(r.dep3||0)+'</td>'+
        '<td>'+numFmt(r.dep4||0)+'</td>'+
        '<td>'+numFmt(r.dep5||0)+'</td>'+
        '<td>'+numFmt(r.dep6||0)+'</td>'+
        '<td>'+numFmt(r.dep7||0)+'</td>';
    } else {
      tr.innerHTML=
        '<td>'+formatCurrency(r.income_from)+' ～</td>'+
        '<td>'+formatCurrency(r.tax_amount||0)+'</td>'+
        '<td><button class="btn-sm btn-edit" onclick="openTaxEditModal(\'' + r.id + '\')">✏️</button> ' +
        '<button class="btn-sm btn-delete" onclick="deleteTaxRow(\'' + r.id + '\')">🗑️</button></td>';
    }
    tbody.appendChild(tr);
  });
  document.getElementById('taxTableTitle').textContent='📄 '+(type==='kou'?'甲欄':'乙欄')+' 税額一覧（'+rows.length+'件）';
  openCollapsible('taxTableSection');
}
async function loadInsuranceTable(type){
  currentInsuranceType=type;
  document.querySelectorAll('.insurance-type-btn').forEach(function(b){b.classList.toggle('active',b.dataset.type===type);});
  var rows=await DB.getInsuranceTable(type),tbody=document.getElementById('insuranceTableBody');tbody.innerHTML='';
  rows.slice().sort(function(a,b){return a.grade-b.grade;}).forEach(function(r){var tr=document.createElement('tr');tr.innerHTML='<td>'+r.label+'</td><td>'+formatCurrency(r.standard)+'</td><td>'+formatCurrency(r.monthly_min)+' 〜 '+(r.monthly_max>=999999?'上限なし':formatCurrency(r.monthly_max))+'</td><td>'+formatCurrency(r.employee)+'</td><td>'+formatCurrency(r.employer)+'</td>';tbody.appendChild(tr);});
  document.getElementById('insuranceTableTitle').textContent='📄 '+(insuranceLabels[type]||type)+' 保険料一覧（'+rows.length+'件）';
  openCollapsible('insuranceTableSection');
}
function openTaxCsvModal(){document.getElementById('taxCsvType').value=currentTaxType;document.getElementById('taxCsvFile').value='';document.getElementById('taxCsvPreview').style.display='none';document.getElementById('taxCsvPreviewBody').innerHTML='';openModal('taxCsvModal');}
var taxCsvParsed=[];
async function previewTaxCsv(){
  var file=document.getElementById('taxCsvFile').files[0];
  if(!file){showToast('ファイルを選択してください','error');return;}
  var text=await file.text(),lines=text.split('\n').filter(function(l){return l.trim();});
  taxCsvParsed=[];
  var tbody=document.getElementById('taxCsvPreviewBody');tbody.innerHTML='';
  var type=document.getElementById('taxCsvType').value;
  var firstCol=lines[0].split(',')[0].trim().replace(/"/g,'');
  var dl=isNaN(parseInt(firstCol))?lines.slice(1):lines;
  if(type==='kou'){
    document.getElementById('taxCsvPreviewHeader').innerHTML=
      '<th>以上</th><th>未満</th><th>0人</th><th>1人</th><th>2人</th><th>3人</th><th>4人</th><th>5人</th><th>6人</th><th>7人</th>';
    for(var i=0;i<dl.length;i++){
      var cols=dl[i].split(',').map(function(c){return c.trim().replace(/[,"¥\u00a5]/g,'');});
      if(cols.length<3)continue;
      var from=parseInt(cols[0]);if(isNaN(from))continue;
      var to=cols[1]?parseInt(cols[1]):null;
      var deps={};
      for(var d=0;d<8;d++) deps['dep'+d]=parseInt(cols[d+2])||0;
      taxCsvParsed.push(Object.assign({income_from:from,income_to:to},deps));
      var tr=document.createElement('tr');
      tr.innerHTML='<td>'+formatCurrency(from)+'</td><td>'+(to?formatCurrency(to):'-')+'</td>'+
        '<td>'+deps.dep0+'</td><td>'+deps.dep1+'</td><td>'+deps.dep2+'</td><td>'+deps.dep3+'</td>'+
        '<td>'+deps.dep4+'</td><td>'+deps.dep5+'</td><td>'+deps.dep6+'</td><td>'+deps.dep7+'</td>';
      tbody.appendChild(tr);
    }
  } else {
    document.getElementById('taxCsvPreviewHeader').innerHTML='<th>月収（以上）</th><th>税額</th>';
    for(var i=0;i<dl.length;i++){
      var cols=dl[i].split(',').map(function(c){return c.trim().replace(/[,"¥\u00a5]/g,'');});
      if(cols.length<2)continue;
      var inf=parseInt(cols[0]),ta=parseInt(cols[1]);if(isNaN(inf)||isNaN(ta))continue;
      taxCsvParsed.push({income_from:inf,tax_amount:ta});
      var tr=document.createElement('tr');tr.innerHTML='<td>'+formatCurrency(inf)+' ～</td><td>'+formatCurrency(ta)+'</td>';
      tbody.appendChild(tr);
    }
  }
  document.getElementById('taxCsvPreview').style.display='block';
  document.getElementById('taxCsvCount').textContent=taxCsvParsed.length+'行読み込み済み';
}
async function importTaxCsv(){if(!taxCsvParsed.length){showToast('データがありません','error');return;}var type=document.getElementById('taxCsvType').value;if(!confirmAction(taxCsvParsed.length+'行で税額表（'+(type==='kou'?'甲欄':'乙欄')+'）を上書きしますか？'))return;await DB.replaceTaxTable(type,taxCsvParsed.map(function(r){return Object.assign({},r,{id:_uid()});}));closeModal('taxCsvModal');showToast('税額表を更新しました');loadTaxTable(type);}
function downloadTaxCsvTemplate(){var a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['月収以上,税額\n88000,130\n89000,220'],{type:'text/csv;charset=utf-8;'}));a.download='tax_template.csv';a.click();}
function openInsuranceCsvModal(){document.getElementById('insuranceCsvType').value=currentInsuranceType;document.getElementById('insuranceCsvFile').value='';document.getElementById('insuranceCsvPreview').style.display='none';document.getElementById('insuranceCsvPreviewBody').innerHTML='';openModal('insuranceCsvModal');}
var insuranceCsvParsed=[];
async function previewInsuranceCsv(){var file=document.getElementById('insuranceCsvFile').files[0];if(!file){showToast('ファイルを選択してください','error');return;}var text=await file.text(),lines=text.split('\n').filter(function(l){return l.trim();});insuranceCsvParsed=[];var tbody=document.getElementById('insuranceCsvPreviewBody');tbody.innerHTML='';var first=lines[0].split(',')[0],dl=isNaN(parseInt(first))?lines.slice(1):lines,grade=1;for(var i=0;i<dl.length;i++){var cols=dl[i].split(',').map(function(c){return c.trim().replace(/["\u00a5円,]/g,'');});if(cols.length<4)continue;var standard=parseInt(cols[1])||parseInt(cols[0]),monthly_min=parseInt(cols[2])||0,monthly_max=parseInt(cols[3])||999999,employee=parseInt(cols[4])||parseInt(cols[2]),employer=parseInt(cols[5])||employee;if(isNaN(standard)||isNaN(employee))continue;var label=grade+'等級';insuranceCsvParsed.push({grade:grade,label:label,standard:standard,monthly_min:monthly_min,monthly_max:monthly_max,employee:employee,employer:employer});var tr=document.createElement('tr');tr.innerHTML='<td>'+label+'</td><td>'+formatCurrency(standard)+'</td><td>'+formatCurrency(employee)+'</td>';tbody.appendChild(tr);grade++;}document.getElementById('insuranceCsvPreview').style.display='block';document.getElementById('insuranceCsvCount').textContent=insuranceCsvParsed.length+'等級分読み込み済み';}
async function importInsuranceCsv(){if(!insuranceCsvParsed.length){showToast('データがありません','error');return;}var type=document.getElementById('insuranceCsvType').value,label=insuranceLabels[type]||type;if(!confirmAction(insuranceCsvParsed.length+'等級で'+label+'料額表を上書きしますか？'))return;
  var prefix={pension:'p',health:'h',health_nursing:'hn',child_support:'cs'}[type]||'g';
  var oldRows=await DB.getInsuranceTable(type);
  await DB.replaceInsuranceTable(type,insuranceCsvParsed.map(function(r){return Object.assign({},r,{id:prefix+r.grade});}));
  // スタッフが参照している等級IDを新しいIDに付け替え（等級番号で対応）
  var field=type==='pension'?'pension_grade_id':type==='child_support'?'child_support_grade_id':'health_grade_id';
  var noField=type==='pension'?'pension_grade_no':type==='child_support'?'child_support_grade_no':'health_grade_no';
  var allStaff=await DB.getStaff(),fixed=0;
  for(var si=0;si<allStaff.length;si++){
    var st=allStaff[si],cur=st[field];if(!cur)continue;
    var old=oldRows.find(function(r){return r.id===cur;});
    if(!old)continue;
    var newId=prefix+old.grade;
    if(cur!==newId||st[noField]!==Number(old.grade)){var upd=Object.assign({},st);upd[field]=newId;upd[noField]=Number(old.grade);await DB.saveStaff(upd);fixed++;}
  }
  closeModal('insuranceCsvModal');if(fixed)showToast(fixed+'名のスタッフの等級を新しい表に引き継ぎました');showToast(label+'料額表を更新しました');loadInsuranceTable(type);_pensionTable=[];_healthTable=[];_healthNursingTable=[];_childSupportTable=[];}
function downloadInsuranceCsvTemplate(){var a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['等級,標準報酬月額,月収下限,月収上限,被保険者負担,事業主負担\n1,88000,0,93000,8052,8052'],{type:'text/csv;charset=utf-8;'}));a.download='insurance_template.csv';a.click();}
async function openTaxModal(id){document.getElementById('taxId').value=id||'';document.getElementById('taxIncomeFrom').value='';document.getElementById('taxAmount').value='';if(id){var rows=await DB.getTaxTable(currentTaxType),row=rows.find(function(r){return r.id===id;});if(row){document.getElementById('taxIncomeFrom').value=row.income_from;document.getElementById('taxAmount').value=row.tax_amount;}}openModal('taxModal');}
function openTaxEditModal(id){openTaxModal(id);}
async function saveTaxRow(){var id=document.getElementById('taxId').value,inf=parseInt(document.getElementById('taxIncomeFrom').value),ta=parseInt(document.getElementById('taxAmount').value);if(isNaN(inf)||isNaN(ta)){showToast('金額を正しく入力してください','error');return;}var row={income_from:inf,tax_amount:ta};if(id)row.id=id;await DB.saveTaxRow(currentTaxType,row);closeModal('taxModal');showToast('保存しました');loadTaxTable(currentTaxType);}
async function deleteTaxRow(id){if(!confirmAction('この行を削除しますか？'))return;await DB.deleteTaxRow(currentTaxType,id);showToast('削除しました');loadTaxTable(currentTaxType);}

async function loadLeaveTab(){var staff=await DB.getStaff(),sel=document.getElementById('leaveStaffSelect'),cv=sel.value;sel.innerHTML='<option value="">全スタッフ</option>';staff.filter(function(s){return s.is_active;}).forEach(function(s){var o=document.createElement('option');o.value=s.id;o.textContent=s.name;if(s.id===cv)o.selected=true;sel.appendChild(o);});await loadLeaveList();}
async function loadLeaveList(){
  var staffId=document.getElementById('leaveStaffSelect').value,staff=await DB.getStaff(),tbody=document.getElementById('leaveTableBody'),leaveData=await DB.getLeaveAll();
  if(!staffId){
    document.getElementById('leaveDetailSection').style.display='none';
    tbody.closest('table').querySelector('thead tr').innerHTML='<th>スタッフ</th><th>入社日</th><th>毎年の付与月</th><th>次回の付与</th><th>付与日数</th><th>使用日数</th><th>時効消滅</th><th>残日数</th><th>詳細</th>';tbody.innerHTML='<tr><td colspan="9" class="empty-cell">読み込み中...</td></tr>';
    var today=todayStr();
    var _act=staff.filter(function(s){return s.is_active;});
    var _ginfo=await loadLeaveGrantInfo(_act,leaveData);
    renderLeaveGrantNotice(_act,_ginfo);
    tbody.innerHTML='';
    _act.forEach(function(s){var b=calcLeaveBalance(leaveData.filter(function(l){return l.staff_id===s.id;}),today);var g=_ginfo[s.id]||{};var tr=document.createElement('tr');if(g.thisMonth)tr.style.background='#fff7ed';tr.innerHTML='<td>'+s.name+'</td><td>'+(s.hire_date?_ymdJP(s.hire_date):'<span style="color:#d97706;">未登録</span>')+'</td><td>'+(g.month?'<strong>毎年'+g.month+'月'+g.day+'日</strong>':'-')+'</td><td>'+grantCellHtml(g)+'</td><td>'+b.granted+'日</td><td>'+b.used+'日</td><td>'+(b.expired>0?'<span style="color:#dc2626;">'+b.expired+'日</span>':'-')+'</td><td><strong style="color:'+(b.remaining<3?'#dc2626':'#16a34a')+'">'+b.remaining+'日</strong></td><td><button class="btn-sm btn-edit" onclick="selectLeaveStaff(\''+s.id+'\')">詳細</button></td>';tbody.appendChild(tr);});
    if(!_act.length)tbody.innerHTML='<tr><td colspan="9" class="empty-cell">スタッフが登録されていません</td></tr>';return;
  }
  var s=staff.find(function(x){return x.id===staffId;}),leaves=leaveData.filter(function(l){return l.staff_id===staffId;});
  var bal=calcLeaveBalance(leaves,todayStr());
  var granted=bal.granted,used=bal.used,remaining=bal.remaining;
  document.getElementById('leaveDetailSection').style.display='block';document.getElementById('leaveStaffName').textContent=s?s.name:'';document.getElementById('leaveGranted').textContent=granted+'日';document.getElementById('leaveUsed').textContent=used+'日'+(bal.expired>0?'（時効消滅 '+bal.expired+'日）':'');document.getElementById('leaveRemaining').textContent=remaining+'日';document.getElementById('leaveRemaining').style.color=remaining<3?'#dc2626':'#16a34a';
  var _gi=document.getElementById('leaveGrantInfo');
  if(_gi&&s){
    document.getElementById('leaveGrantNotice').style.display='none';
    _gi.innerHTML='付与月を確認中...';
    var _g=(await loadLeaveGrantInfo([s],leaveData))[s.id]||{};
    _gi.innerHTML = _g.excluded ? '🗓️ 有給の付与：対象外（'+_g.excluded+'）'
      : _g.noHire ? '🗓️ 入社日が登録されていません。スタッフ管理で入社日を登録すると、付与月が表示されます。'
      : (_g.month ? '🗓️ <strong>毎年'+_g.month+'月'+_g.day+'日</strong>に付与（入社日 '+_ymdJP(s.hire_date)+'）<br>次回：'+grantCellHtml(_g)+
        (_g.eval && !_g.registered && _g.eval.days>0 && (_g.thisMonth || _g.eval.date<=todayStr()) ? ' <button class="btn-sm btn-edit" onclick="openLeaveGrantModal(\''+s.id+'\',\''+_g.eval.date+'\','+_g.eval.days+',\'法定付与（勤続'+_yearsLabel(_g.eval.years)+'・'+_g.eval.label+'・判定期間の出勤'+_g.eval.counted+'日）\')">＋ 付与を登録</button>' : (_g.registered?' <span class="leave-notice-done">✅ 登録済み</span>':'')) : '');
  }
  tbody.closest('table').querySelector('thead tr').innerHTML='<th>日付</th><th>種別</th><th>日数</th><th>理由</th><th>操作</th>';tbody.innerHTML='';
  leaves.slice().sort(function(a,b){return a.date>b.date?-1:1;}).forEach(function(l){var tr=document.createElement('tr');tr.innerHTML='<td>'+formatDateJP(l.date)+'</td><td><span class="badge '+(l.type==='grant'?'badge-active':'badge-special')+'">'+(l.type==='grant'?'付与':'使用')+'</span></td><td>'+l.days+'日</td><td>'+(l.reason||'-')+'</td><td style="white-space:nowrap;"><button class="btn-sm btn-edit" onclick="openLeaveEditModal(\''+l.id+'\')" style="margin-right:4px;">✏️ 編集</button><button class="btn-sm btn-delete" onclick="deleteLeave(\''+l.id+'\')">🗑️ 削除</button></td>';tbody.appendChild(tr);});
  if(!leaves.length)tbody.innerHTML='<tr><td colspan="5" class="empty-cell">有休記録がありません</td></tr>';
}
// ============================================================
// 有給の付与月・付与日数（出勤日数に応じて）
// ============================================================
async function loadLeaveGrantInfo(staffList, leaveData){
  var today = todayStr(), now = new Date();
  // 直近14か月分の勤怠を取得（判定期間は最長1年）
  var months = [];
  for(var i=13; i>=0; i--){ var d = new Date(now.getFullYear(), now.getMonth()-i, 1); months.push({ year:d.getFullYear(), month:d.getMonth()+1 }); }
  var atts = await Promise.all(months.map(function(m){ return DB.getAttendance(m).catch(function(){ return []; }); }));
  var all = [].concat.apply([], atts);
  var curMonthStart = today.slice(0,7) + '-01';
  var info = {};
  staffList.forEach(function(s){
    if(s.type === 'officer'){ info[s.id] = { excluded:'役員' }; return; }
    if(!s.hire_date){ info[s.id] = { noHire:true }; return; }
    var grants = leaveGrantDates(s.hire_date, addMonthsStr(today, 13));
    var next = grants.find(function(g){ return g.date >= curMonthStart; });
    if(!next){ info[s.id] = { noHire:false, none:true }; return; }
    var workDates = all.filter(function(r){ return r.staff_id === s.id && r.clock_in_actual; }).map(function(r){ return r.date; })
      .concat(leaveData.filter(function(l){ return l.staff_id === s.id && l.type === 'use' && l.date; }).map(function(l){ return l.date; }));
    var ev = evaluateLeaveGrant(s, next, workDates, today);
    var gm = Number(next.date.slice(5,7)), gd = Number(next.date.slice(8,10));
    // 付与日の前後1か月に「付与」の記録があれば登録済み
    var lo = addMonthsStr(next.date, -1), hi = addMonthsStr(next.date, 1);
    var registered = leaveData.some(function(l){ return l.staff_id === s.id && l.type === 'grant' && l.date >= lo && l.date <= hi; });
    info[s.id] = { month: gm, day: gd, eval: ev, registered: registered, thisMonth: next.date.slice(0,7) === today.slice(0,7) };
  });
  return info;
}
function _ymdJP(ds){ if(!ds) return ""; var p=ds.split("-").map(Number); return p[0]+"年"+p[1]+"月"+p[2]+"日"; }
function _yearsLabel(y){ var yy = Math.floor(y), half = y - yy >= 0.5; return (yy ? yy+'年' : '') + (half ? '6か月' : ''); }
function grantCellHtml(g){
  if(!g) return '-';
  if(g.excluded) return '<span style="color:var(--text-muted);">対象外（'+g.excluded+'）</span>';
  if(g.noHire) return '<span style="color:#d97706;">入社日を登録してください</span>';
  if(g.none) return '-';
  var e = g.eval;
  return _ymdJP(e.date)+'<br><span style="font-size:.75rem;color:var(--text-muted);">'+(e.isEstimate?'見込み ':'')+'<strong style="color:var(--accent-h);">'+e.days+'日</strong>（勤続'+_yearsLabel(e.years)+'・'+e.label+'・出勤'+e.counted+'日'+(e.isEstimate?'／年換算'+e.annual+'日':'')+'）</span>';
}
function renderLeaveGrantNotice(staffList, info){
  var box = document.getElementById('leaveGrantNotice');
  if(!box) return;
  var m = new Date().getMonth()+1;
  var rows = staffList.filter(function(s){ return info[s.id] && info[s.id].thisMonth; });
  if(!rows.length){ box.style.display='none'; box.innerHTML=''; return; }
  box.style.display='block';
  box.innerHTML = '<div class="leave-notice"><div class="leave-notice-title">📅 今月（'+m+'月）は有給の付与月です</div>'+
    rows.map(function(s){
      var g = info[s.id], e = g.eval;
      var reason = '法定付与（勤続'+_yearsLabel(e.years)+'・'+e.label+'・判定期間の出勤'+e.counted+'日）';
      return '<div class="leave-notice-row"><strong>'+s.name+'</strong><span>'+_ymdJP(e.date)+' 付与</span>'+
        '<span><strong style="color:var(--accent-h);">'+e.days+'日</strong>（勤続'+_yearsLabel(e.years)+'・'+e.label+'・出勤'+e.counted+'日'+(e.isEstimate?'・見込み':'')+'）</span>'+
        (g.registered ? '<span class="leave-notice-done">✅ 登録済み</span>'
          : (e.days > 0 ? '<button class="btn-sm btn-edit" onclick="openLeaveGrantModal(\''+s.id+'\',\''+e.date+'\','+e.days+',\''+reason+'\')">＋ 付与を登録</button>' : '<span style="color:var(--text-muted);">付与なし</span>'))+
        '</div>';
    }).join('')+
    '<div class="leave-notice-foot">※ 付与日数は判定期間の出勤日数（有休取得日を含む）から計算しています。出勤率が8割未満の人は付与されません。</div></div>';
}
async function openLeaveGrantModal(staffId, date, days, reason){
  document.getElementById('leaveStaffSelect').value = staffId;
  await openLeaveModal();
  document.getElementById('leaveModalStaff').value = staffId;
  document.getElementById('leaveType').value = 'grant';
  document.getElementById('leaveDate').value = date;
  document.getElementById('leaveDays').value = days;
  document.getElementById('leaveHours').value = '';
  document.getElementById('leaveReason').value = reason;
  if(typeof onLeaveStaffChange === 'function') onLeaveStaffChange();
}

function selectLeaveStaff(staffId){document.getElementById('leaveStaffSelect').value=staffId;loadLeaveList();}
async function openLeaveModal(){
  var staffId=document.getElementById('leaveStaffSelect').value,staff=await DB.getStaff(),sel=document.getElementById('leaveModalStaff');
  sel.innerHTML='';
  staff.filter(function(s){return s.is_active;}).forEach(function(s){var o=document.createElement('option');o.value=s.id;o.textContent=s.name;if(s.id===staffId)o.selected=true;sel.appendChild(o);});
  document.getElementById('leaveModalTitle').textContent='➕ 有休を追加';
  document.getElementById('leaveEditId').value='';
  document.getElementById('leaveDate').value=todayStr();
  document.getElementById('leaveType').value='use';
  document.getElementById('leaveDays').value='1';
  document.getElementById('leaveHours').value='';
  document.getElementById('leaveReason').value='';
  toggleLeaveHoursField(staff, staffId);
  openModal('leaveModal');
}

async function onLeaveStaffChange(){
  var staffId = document.getElementById('leaveModalStaff').value;
  var staff = await DB.getStaff();
  toggleLeaveHoursField(staff, staffId);
}

function toggleLeaveHoursField(staff, staffId){
  var s = staff ? staff.find(function(x){return x.id===staffId;}) : null;
  var isHourly = s && s.type==='hourly';
  var row = document.getElementById('leaveHoursRow');
  var label = document.getElementById('leaveHoursLabel');
  var input = document.getElementById('leaveHours');
  if(row) row.style.display = (isHourly || !s) ? 'block' : 'block'; // 全員表示
  if(label){
    if(isHourly){
      label.textContent = '時間数 *（必須）';
      label.style.color = '#dc2626';
    } else {
      label.textContent = '時間数（任意）';
      label.style.color = '';
    }
  }
  if(input){
    input.required = isHourly;
    input.placeholder = isHourly ? '例: 6.5（必須）' : '例: 6';
  }
}
async function openLeaveEditModal(id){
  var leaveData=await DB.getLeaveAll();
  var l=leaveData.find(function(x){return x.id===id;});
  if(!l){showToast('レコードが見つかりません','error');return;}
  var staff=await DB.getStaff(),sel=document.getElementById('leaveModalStaff');
  sel.innerHTML='';
  staff.filter(function(s){return s.is_active||s.id===l.staff_id;}).forEach(function(s){var o=document.createElement('option');o.value=s.id;o.textContent=s.name+(s.is_active?'':'（退職）');if(s.id===l.staff_id)o.selected=true;sel.appendChild(o);});
  document.getElementById('leaveModalTitle').textContent='✏️ 有休を編集';
  document.getElementById('leaveEditId').value=id;
  document.getElementById('leaveDate').value=l.date||'';
  document.getElementById('leaveType').value=l.type||'grant';
  document.getElementById('leaveDays').value=l.days||'1';
  document.getElementById('leaveHours').value=l.hours||'';
  document.getElementById('leaveReason').value=l.reason||'';
  toggleLeaveHoursField(staff, l.staff_id);
  openModal('leaveModal');
}
async function saveLeave(){
  var id=document.getElementById('leaveEditId').value;
  var staff_id=document.getElementById('leaveModalStaff').value;
  var date=document.getElementById('leaveDate').value;
  var type=document.getElementById('leaveType').value;
  var days=parseFloat(document.getElementById('leaveDays').value)||0;
  var reason=document.getElementById('leaveReason').value.trim();
  if(!staff_id||!date||days<=0){showToast('スタッフ・日付・日数を正しく入力してください','error');return;}
  var hours = parseFloat(document.getElementById('leaveHours').value)||0;
  // パート・時給は使用時に時間数必須（leaveHoursLabelで判定）
  var hoursLabel = document.getElementById('leaveHoursLabel');
  var isHourlyRequired = hoursLabel && hoursLabel.style.color === 'rgb(220, 38, 38)';
  if(type==='use' && isHourlyRequired && hours<=0){
    showToast('パート・時給スタッフの有休使用には時間数の入力が必要です','error');
    return;
  }
  var record={staff_id:staff_id,date:date,type:type,days:days,reason:reason};
  if(hours>0 && type==='use') record.hours=hours;
  if(id) record.id=id;
  await DB.saveLeave(record);
  closeModal('leaveModal');
  showToast(id?'更新しました':'保存しました');
  loadLeaveList();
}
async function deleteLeave(id){if(!confirmAction('この有休記録を削除しますか？'))return;await DB.deleteLeave(id);showToast('削除しました');loadLeaveList();}

// ============================================================
// タブ: 本日の出勤状況
// ============================================================
async function loadTodayTab() {
  var today = todayStr();
  var now = new Date();
  var days = ['日','月','火','水','木','金','土'];
  document.getElementById('todayDate').textContent =
    now.getFullYear()+'年'+(now.getMonth()+1)+'月'+now.getDate()+'日（'+days[now.getDay()]+'） の出勤状況';

  var staff = await DB.getStaff();
  var activeStaff = staff.filter(function(s){ return s.is_active && s.type !== 'officer'; });
  var records = await DB.getAttendance({ year: now.getFullYear(), month: now.getMonth()+1 });
  var todayRecords = records.filter(function(r){ return r.date === today; });
  var staffMap = {};
  activeStaff.forEach(function(s){ staffMap[s.id] = s; });

  var inList = [], doneList = [], outList = [];

  activeStaff.forEach(function(s) {
    var r = todayRecords.find(function(x){ return x.staff_id === s.id; });
    if (!r || !r.clock_in_actual) {
      outList.push(s);
    } else if (r.clock_in_actual && !r.clock_out_actual) {
      inList.push({ staff: s, record: r });
    } else {
      doneList.push({ staff: s, record: r });
    }
  });

  // カウント表示
  document.getElementById('todayCountIn').textContent = inList.length + '人';
  document.getElementById('todayCountDone').textContent = doneList.length + '人';
  document.getElementById('todayCountOut').textContent = outList.length + '人';

  // 出勤中テーブル
  var inBody = document.getElementById('todayInBody');
  inBody.innerHTML = '';
  if (!inList.length) {
    inBody.innerHTML = '<tr><td colspan="4" class="empty-cell">出勤中のスタッフはいません</td></tr>';
  } else {
    // 出勤時刻が早い順
    inList.sort(function(a,b){ return a.record.clock_in_actual > b.record.clock_in_actual ? 1 : -1; });
    inList.forEach(function(item) {
      var nowMins = now.getHours()*60 + now.getMinutes();
      var inMins = timeToMinutes(item.record.clock_in_calc || item.record.clock_in_actual);
      // 昼休み控除（設定時刻で正確に計算）
      var lunchDeduct = 0;
      var _rr = item.record, _st = item.staff;
      var _tlb = _rr.lunch_break !== undefined && _rr.lunch_break !== null ? _rr.lunch_break : _st.lunch_break;
      var _tls = _rr.lunch_start || _st.lunch_start, _tle = _rr.lunch_end || _st.lunch_end;
      if (_tlb && _tls && _tle) {
        var lsM = timeToMinutes(_tls);
        var leM = timeToMinutes(_tle);
        var overlapStart = Math.max(inMins, lsM);
        var overlapEnd   = Math.min(nowMins, leM);
        lunchDeduct = Math.max(0, overlapEnd - overlapStart);
      }
      var workMins = Math.max(0, nowMins - inMins - lunchDeduct);
      var tr = document.createElement('tr');
      tr.style.background = '#f0fdf4';
      tr.innerHTML =
        '<td><strong>' + item.staff.name + '</strong></td>' +
        '<td><span style="font-size:1.05rem;font-weight:700;color:#16a34a;">' + item.record.clock_in_actual + '</span></td>' +
        '<td>' + formatWorkTime(workMins) + '（経過）</td>' +
        '<td><span class="badge badge-type">' + staffTypeLabel(item.staff.type) + '</span></td>';
      inBody.appendChild(tr);
    });
  }

  // 退勤済みテーブル
  var doneBody = document.getElementById('todayDoneBody');
  doneBody.innerHTML = '';
  if (!doneList.length) {
    doneBody.innerHTML = '<tr><td colspan="4" class="empty-cell">退勤済みのスタッフはいません</td></tr>';
  } else {
    doneList.sort(function(a,b){ return a.record.clock_out_actual > b.record.clock_out_actual ? -1 : 1; });
    doneList.forEach(function(item) {
      var r = item.record;
      var lunchBDone = item.staff.lunch_break || false;
      var _todayOut = r.clock_out_actual||r.clock_out_calc;
      var _todayIn  = r.clock_in_calc||r.clock_in_actual;
      var _dl = r.lunch_break !== undefined && r.lunch_break !== null ? r.lunch_break : item.staff.lunch_break;
      var workMins = calcWorkMinutes(_todayIn, _todayOut, _dl, r.lunch_start || item.staff.lunch_start, r.lunch_end || item.staff.lunch_end);
      var tr = document.createElement('tr');
      tr.innerHTML =
        '<td>' + item.staff.name + '</td>' +
        '<td>' + r.clock_in_actual + '</td>' +
        '<td><strong>' + r.clock_out_actual + '</strong></td>' +
        '<td>' + formatWorkTime(Math.max(0,workMins)) + '</td>';
      doneBody.appendChild(tr);
    });
  }

  // 未出勤テーブル
  var outBody = document.getElementById('todayOutBody');
  outBody.innerHTML = '';
  if (!outList.length) {
    outBody.innerHTML = '<tr><td colspan="2" class="empty-cell">未出勤のスタッフはいません</td></tr>';
  } else {
    outList.forEach(function(s) {
      var tr = document.createElement('tr');
      tr.innerHTML =
        '<td>' + s.name + '</td>' +
        '<td><span class="badge badge-type">' + staffTypeLabel(s.type) + '</span></td>';
      outBody.appendChild(tr);
    });
  }
}

// ============================================================
// タブ: 月別出勤表
// ============================================================
async function loadMonthlyTab() {
  // 初回は現在の年月をデフォルトにセット
  var yearEl  = document.getElementById('monthlyYear');
  var monthEl = document.getElementById('monthlyMonth');
  if (!yearEl.dataset.initialized) {
    yearEl.value  = currentYear();
    monthEl.value = currentMonth();
    yearEl.dataset.initialized = '1';
  }
  var year  = parseInt(yearEl.value);
  var month = parseInt(monthEl.value);
  var wrap  = document.getElementById('monthlyTableWrap');
  wrap.innerHTML = '<p style="padding:20px;color:var(--text-muted);">読み込み中...</p>';

  // Firestoreから最新のスタッフデータを取得（paid_leave_hoursを確実に反映）
  var staff   = await DB.getStaff();
  var active  = staff.filter(function(s){ return s.type !== 'officer' && s.type !== 'contract' && isEmployedInMonth(s, year, month); });
  var records = await DB.getAttendance({ year: year, month: month });
  var allLeave = await DB.getLeaveAll();
  // 当月の有給使用データ
  var ymStr = year + '-' + String(month).padStart(2,'0');


  // 月の日数を取得
  var daysInMonth = new Date(year, month, 0).getDate();
  var days = [];
  for (var d = 1; d <= daysInMonth; d++) days.push(d);

  var dayNames = ['日','月','火','水','木','金','土'];

  // テーブル構築
  var html = '<table class="monthly-table">';

  // ヘッダー行1: 月名
  html += '<thead>';
  html += '<tr><th class="monthly-name-col" rowspan="2">氏名</th>';
  days.forEach(function(d) {
    var date = new Date(year, month-1, d);
    var dow  = date.getDay();
    var cls  = dow===0?'monthly-sun':dow===6?'monthly-sat':'';
    html += '<th class="monthly-day-col '+cls+'">' + d + '<br><span class="monthly-dow">'+dayNames[dow]+'</span></th>';
  });
  html += '<th class="monthly-total-col">出勤<br>日数</th><th class="monthly-total-col">出勤<br>時間</th></tr>';
  html += '</thead>';

  // スタッフ行
  html += '<tbody>';
  active.forEach(function(s) {
    var staffRecords = records.filter(function(r){ return r.staff_id === s.id; });
    var totalDays = 0, totalMins = 0;
    // paid_leave_hoursが未設定の場合：社員は6時間、それ以外は7.5時間
    var defaultLeaveH = (s.type==='employee') ? 6 : 7.5;
    var paidLeaveHours = s.paid_leave_hours || defaultLeaveH;

    // 当月の有給使用日データ
    var staffLeave = allLeave.filter(function(r){ return r.staff_id === s.id && r.type === 'use' && r.date && r.date.startsWith(ymStr); });
    var leaveDates = {};
    staffLeave.forEach(function(r){ leaveDates[r.date] = (leaveDates[r.date]||0) + (parseFloat(r.days)||1); });

    html += '<tr><td class="monthly-name-cell">' + s.name + '</td>';

    days.forEach(function(d) {
      var dateStr = year + '-' + String(month).padStart(2,'0') + '-' + String(d).padStart(2,'0');
      var date    = new Date(year, month-1, d);
      var dow     = date.getDay();
      var r = staffRecords.find(function(x){ return x.date === dateStr; });
      var cls = dow===0?'monthly-sun':dow===6?'monthly-sat':'';
      var isLeaveDay = leaveDates[dateStr] !== undefined;

      if (r && r.clock_in_actual) {
        var _oc = r.clock_out_actual||r.clock_out_calc;
        var _rlb=r.lunch_break!==undefined?r.lunch_break:s.lunch_break;
        var _rls=r.lunch_start||s.lunch_start;
        var _rle=r.lunch_end||s.lunch_end;
        var mins = _oc ? calcWorkMinutes(r.clock_in_calc, _oc, _rlb, _rls, _rle) : 0;
        totalDays++;
        totalMins += mins;
        // 出勤日に有休もある場合は有休時間も加算
        if(isLeaveDay){
          var leaveRecsSameDay = allLeave.filter(function(lr){return lr.staff_id===s.id&&lr.type==='use'&&lr.date===dateStr;});
          var leaveHoursSameDay = leaveRecsSameDay.reduce(function(a,lr){return a+(lr.hours||0);},0);
          // 有休時間は加算しない（含み済み）
          // 有休時間は加算しない（含み済み）
        }
        var inTime  = r.clock_in_actual  || '-';
        var outTime = r.clock_out_actual || '未退勤';
        var outCls  = r.clock_out_actual ? '' : 'monthly-missing';
        html += '<td class="monthly-cell '+cls+'" style="position:relative;">' +
          '<span class="monthly-in">'  + inTime  + '</span><br>' +
          '<span class="monthly-out '+outCls+'">' + outTime + '</span><br>' +
          (isLeaveDay ? '<span class="monthly-leave-badge">有休' + leaveDates[dateStr] + '日</span><br>' : '') +
          '<button class="monthly-edit-btn" onclick="openAttendanceEditModal(\'' + r.id + '\',' + year + ',' + month + ')">✏️</button>' +
          '</td>';
      } else if (isLeaveDay) {
        // 有休取得日（出勤なし）
        var leaveDays = leaveDates[dateStr];
        // 有休管理の時間数を取得
        var leaveRecsDay = allLeave.filter(function(r){return r.staff_id===s.id&&r.type==='use'&&r.date===dateStr;});
        var leaveHoursDay = leaveRecsDay.reduce(function(a,r){return a+leaveHoursOf(s,r);},0);
        var leaveLabel = leaveDays+'日（'+leaveHoursDay+'h）';
        html += '<td class="monthly-cell monthly-leave '+cls+'" style="position:relative;">' +
          '<span class="monthly-leave-day">🌿 有休</span><br>' +
          '<span class="monthly-leave-time">' + leaveLabel + '</span><br>' +
          '<button class="monthly-add-btn" onclick="openAttendanceAddModal(\'' + dateStr + '\',\'' + s.id + '\')">➕</button>' +
          '</td>';
      } else {
        html += '<td class="monthly-cell monthly-empty '+cls+'" style="position:relative;">' +
          '<button class="monthly-add-btn" onclick="openAttendanceAddModal(\'' + dateStr + '\',\'' + s.id + '\')">➕</button>' +
          '</td>';
      }
    });

    // 合計（有休時間含む）
    // 勤怠管理と同じ時間:分形式で表示
    var totalStr = formatWorkTime(totalMins);
    var totalLeave = Object.values(leaveDates).reduce(function(a,b){return a+b;},0);
    html += '<td class="monthly-total-cell">' + totalDays + '日' + (totalLeave>0?'<br><span style="font-size:.7rem;color:#16a34a;">有休'+totalLeave+'日</span>':'') + '</td>';
    // 出勤時間は有休の時間を含めた合計
    var _lvm = monthLeaveSummary(s, allLeave, year, month).mins;
    html += '<td class="monthly-total-cell">' + formatWorkTime(totalMins + _lvm) +
      (_lvm>0 ? '<br><span style="font-size:.68rem;color:var(--success);">うち有休 '+formatWorkTime(_lvm)+'</span>' : '') + '</td>';
    html += '</tr>';
  });

  html += '</tbody></table>';

  wrap.innerHTML = html;
  // スマホ用：1人ずつのカレンダー表示
  renderMonthlySp({ year: year, month: month, staff: active, records: records, leaves: allLeave });

  // 現在の月のデフォルト選択
  document.getElementById('monthlyMonth').value = month;
  document.getElementById('monthlyYear').value  = year;
}

// ============================================================
// 月別出勤表（スマホ用カレンダー）
// ============================================================
var _spMonthly = null, _spMonthlyStaffId = null;
function renderMonthlySp(data){
  if(data) _spMonthly = data;
  var d = _spMonthly, box = document.getElementById('monthlyCalendarSp');
  if(!d || !box) return;
  if(!d.staff.length){ box.innerHTML = '<div class="sp-empty">表示できるスタッフがいません</div>'; return; }
  if(!_spMonthlyStaffId || !d.staff.some(function(s){ return s.id === _spMonthlyStaffId; })) _spMonthlyStaffId = d.staff[0].id;
  var s = d.staff.find(function(x){ return x.id === _spMonthlyStaffId; });
  var ym = d.year + '-' + String(d.month).padStart(2,'0');
  var recs = d.records.filter(function(r){ return r.staff_id === s.id; });
  var leaves = d.leaves.filter(function(l){ return l.staff_id === s.id && l.type === 'use' && l.date && l.date.indexOf(ym) === 0; });
  var today = todayStr();

  // スタッフ選択（横スクロールのチップ）
  var html = '<div class="sp-staff-chips">';
  d.staff.forEach(function(x){
    html += '<button type="button" class="sp-chip'+(x.id===s.id?' active':'')+'" onclick="selectMonthlySpStaff(\''+x.id+'\')">'+x.name+'</button>';
  });
  html += '</div>';

  // 日ごとの集計
  var dim = new Date(d.year, d.month, 0).getDate(), totalDays = 0, totalMins = 0, totalLeave = 0, cells = [];
  for(var day=1; day<=dim; day++){
    var ds = ym + '-' + String(day).padStart(2,'0');
    var r = recs.find(function(x){ return x.date === ds && x.clock_in_actual; });
    var lv = leaves.filter(function(l){ return l.date === ds; }).reduce(function(a,l){ return a + (parseFloat(l.days)||1); }, 0);
    var mins = 0;
    if(r){
      var out = r.clock_out_actual || r.clock_out_calc;
      var lb = r.lunch_break !== undefined ? r.lunch_break : s.lunch_break;
      mins = out ? calcWorkMinutes(r.clock_in_calc, out, lb, r.lunch_start || s.lunch_start, r.lunch_end || s.lunch_end) : 0;
      totalDays++; totalMins += mins;
    }
    totalLeave += lv;
    cells.push({ day: day, ds: ds, r: r, lv: lv, mins: mins, dow: new Date(d.year, d.month-1, day).getDay() });
  }

  html += '<div class="sp-summary">'+
    '<div><span>出勤</span><strong>'+totalDays+'<small>日</small></strong></div>'+
    '<div><span>勤務時間</span><strong>'+formatWorkTime(totalMins).replace('時間','<small>時間</small>').replace('分','<small>分</small>')+'</strong></div>'+
    '<div><span>有休</span><strong>'+totalLeave+'<small>日</small></strong>'+(function(){var m=monthLeaveSummary(s,d.leaves,d.year,d.month).mins;return m>0?'<span style="margin-top:2px;color:var(--success);">'+formatWorkTime(m)+'</span>':'';})()+'</div>'+
  '</div>';

  html += '<div class="sp-cal">';
  ['日','月','火','水','木','金','土'].forEach(function(w,i){ html += '<div class="sp-cal-head'+(i===0?' sun':i===6?' sat':'')+'">'+w+'</div>'; });
  for(var b=0; b<cells[0].dow; b++) html += '<div class="sp-cal-cell blank"></div>';
  cells.forEach(function(c){
    var cls = 'sp-cal-cell' + (c.dow===0?' sun':c.dow===6?' sat':'') + (c.ds===today?' today':'') + (c.r?' worked':'') + (c.lv&&!c.r?' leave':'');
    var click = c.r ? 'openAttendanceEditModal(\''+c.r.id+'\','+d.year+','+d.month+')' : 'openAttendanceAddModal(\''+c.ds+'\',\''+s.id+'\')';
    html += '<button type="button" class="'+cls+'" onclick="'+click+'">';
    html += '<span class="sp-day">'+c.day+'</span>';
    if(c.r){
      html += '<span class="sp-in">'+c.r.clock_in_actual+'</span>';
      html += c.r.clock_out_actual ? '<span class="sp-out">'+c.r.clock_out_actual+'</span>' : '<span class="sp-missing">未退勤</span>';
    }
    if(c.lv) html += '<span class="sp-leave">🌿有休</span>';
    html += '</button>';
  });
  html += '</div>';
  html += '<p class="sp-hint">日付をタップすると打刻の修正・追加ができます</p>';
  box.innerHTML = html;
  var act = box.querySelector('.sp-chip.active');
  if(act && act.scrollIntoView) act.scrollIntoView({ block:'nearest', inline:'center' });
}
function selectMonthlySpStaff(id){ _spMonthlyStaffId = id; renderMonthlySp(); }

async function saveOfficerWorkDays(staffId, days, year, month) {
  var d = days !== '' ? parseInt(days) : null;
  var existing = await getMonthlyInput(year, month, staffId);
  await saveMonthlyInputData(year, month, staffId, Object.assign({}, existing, { work_days: d }));
  showToast('出勤日数を保存しました');
  // 合計欄を更新
  var totalCell = document.querySelector('.officer-workdays-input[data-staff="' + staffId + '"]');
  if(totalCell) totalCell.value = days;
}

function printMonthly() {
  window.print();
}

// ============================================================
// 給与明細設定
// ============================================================
var _payslipSettings = null;
var _currentPsTab = 'common';

async function getPayslipSettings() {
  if (_payslipSettings) return _payslipSettings;
  // 常にFirestoreの最新設定を優先（どのパソコンでも同じ設定で計算する）
  try {
    var db = getDB();
    if (db) {
      var snap = await db.collection('payslip_settings').doc('main').get();
      if (snap.exists) {
        _payslipSettings = snap.data();
        try { localStorage.setItem('payslip_settings', JSON.stringify(_payslipSettings)); } catch(e2) {}
        return _payslipSettings;
      }
    }
  } catch(e) { console.warn('payslip settings load failed:', e); }
  // 取得できない時だけブラウザ保存分を使う
  try {
    var stored = localStorage.getItem('payslip_settings');
    if (stored) { _payslipSettings = JSON.parse(stored); return _payslipSettings; }
  } catch(e) {}
  _payslipSettings = {
    company:'合同会社エニクック', pay_day:10,
    font_size:'medium', orientation:'portrait', color:'blue', show_detail:'collapse',
    note:'いつも有難うございます。',
    pay_items_hourly:[], pay_items_employee:[], pay_items_officer:[]
  };
  return _payslipSettings;
}

function switchPsTab(type) {
  _currentPsTab = type;
  document.querySelectorAll('.ps-set-tab').forEach(function(b){b.classList.toggle('active', b.dataset.ptype===type);});
  document.querySelectorAll('.ps-set-panel').forEach(function(p){p.style.display='none';});
  document.getElementById('ps-panel-'+type).style.display='block';
}

async function loadPayslipSettingTab() {
  _payslipSettings = null;
  var s = await getPayslipSettings();
  document.getElementById('ps_company').value    = s.company || '合同会社エニクック';
  document.getElementById('ps_pay_day').value    = s.pay_day || 10;
  document.getElementById('ps_font_size').value  = s.font_size || 'medium';
  document.getElementById('ps_orientation').value= s.orientation || 'portrait';
  document.getElementById('ps_color').value      = s.color || 'blue';
  document.getElementById('ps_show_detail').value= s.show_detail || 'collapse';
  document.getElementById('ps_note').value       = s.note || '';
  ['hourly','employee','officer'].forEach(function(t){
    var wrap = document.getElementById('payItemsWrap_'+t);
    wrap.innerHTML = '';
    (s['pay_items_'+t]||[]).forEach(function(item){addPayItem(t,item.name,item.amount,false,item.category||'pay',item.calc_add||'add',item.tax_type||'taxable',item.wage_type||'wage',item.salary_type||'included',item.wage_fixed||'fixed');});
  });
  switchPsTab('common');
}

async function savePayslipSettings() {
  var s = {
    company:     document.getElementById('ps_company').value.trim(),
    pay_day:     parseInt(document.getElementById('ps_pay_day').value)||10,
    font_size:   document.getElementById('ps_font_size').value,
    orientation: document.getElementById('ps_orientation').value,
    color:       document.getElementById('ps_color').value,
    show_detail: document.getElementById('ps_show_detail').value,
    note:        document.getElementById('ps_note').value.trim(),
    pay_items_hourly:[], pay_items_employee:[], pay_items_officer:[]
  };
  ['hourly','employee','officer'].forEach(function(t){
    document.querySelectorAll('#payItemsWrap_'+t+' .pay-item-row').forEach(function(row){
      var name     = row.querySelector('.pay-item-name').value.trim();
      var amt      = parseInt(row.querySelector('.pay-item-amount').value)||0;
      var cat      = row.querySelector('.pay-item-category')    ? row.querySelector('.pay-item-category').value    : 'pay';
      var calc_add = row.querySelector('.pay-item-calc-add')    ? row.querySelector('.pay-item-calc-add').value    : 'add';
      var tax_type = row.querySelector('.pay-item-tax-type')    ? row.querySelector('.pay-item-tax-type').value    : 'taxable';
      var wage_type= row.querySelector('.pay-item-wage-type')   ? row.querySelector('.pay-item-wage-type').value   : 'wage';
      var sal_type  = row.querySelector('.pay-item-salary-type')  ? row.querySelector('.pay-item-salary-type').value  : 'included';
      var wage_fixed = row.querySelector('.pay-item-salary-fixed') ? row.querySelector('.pay-item-salary-fixed').value : 'fixed';
      if(name) s['pay_items_'+t].push({name:name, amount:amt, category:cat, calc_add:calc_add, tax_type:tax_type, wage_type:wage_type, salary_type:sal_type, wage_fixed:wage_fixed});
    });
  });
  _payslipSettings = s;
  localStorage.setItem('payslip_settings', JSON.stringify(s));
  try {
    var db = getDB();
    if (db) await db.collection('payslip_settings').doc('main').set(s);
  } catch(e) { console.warn('Firestore save failed:', e); }
  showToast('給与明細設定を保存しました');
}

function addPayItem(type, name, amount, isAuto, category, calc_add, tax_type, wage_type, salary_type, wage_fixed) {
  var wrap = document.getElementById('payItemsWrap_'+type);
  if (!wrap) return;
  var rows = wrap.querySelectorAll('.pay-item-row');
  if (rows.length >= 8) { showToast('支給項目は最大8項目です', 'error'); return; }
  var cat   = category   || 'pay';
  var cadd  = (calc_add  === undefined || calc_add  === null) ? 'add' : calc_add;
  var ttax  = tax_type   || 'taxable';
  var twage = wage_type  || 'wage';
  var tsal  = salary_type|| 'included';
  var tfixed= wage_fixed || 'fixed';
  var div = document.createElement('div');
  div.className = 'pay-item-row';
  div.draggable = true;
  div.style.cssText = 'margin-bottom:12px;background:#f8fafc;padding:14px;border-radius:12px;border:1px solid var(--border);cursor:grab;';

  // ドラッグ&ドロップで並べ替え
  div.addEventListener('dragstart', function(e){ e.dataTransfer.effectAllowed='move'; window._dragRow=div; div.style.opacity='0.5'; });
  div.addEventListener('dragend',   function(){ div.style.opacity='1'; window._dragRow=null; });
  div.addEventListener('dragover',  function(e){ e.preventDefault(); e.dataTransfer.dropEffect='move'; div.style.borderColor='var(--accent)'; });
  div.addEventListener('dragleave', function(){ div.style.borderColor='var(--border)'; });
  div.addEventListener('drop',      function(e){
    e.preventDefault(); div.style.borderColor='var(--border)';
    if (window._dragRow && window._dragRow !== div) {
      var parent = div.parentNode;
      var allRows = Array.from(parent.querySelectorAll('.pay-item-row'));
      var fromIdx = allRows.indexOf(window._dragRow);
      var toIdx   = allRows.indexOf(div);
      if (fromIdx < toIdx) parent.insertBefore(window._dragRow, div.nextSibling);
      else parent.insertBefore(window._dragRow, div);
    }
  });

  // 行の内容を構築
  var row1 = document.createElement('div');
  row1.style.cssText = 'display:grid;grid-template-columns:2fr 1fr 1fr 1fr auto;gap:8px;align-items:end;margin-bottom:10px;';

  // ドラッグハンドル＋項目名
  var nameDiv = document.createElement('div');
  nameDiv.innerHTML = '<label class="pi-label">☰ 項目名</label><input type="text" class="form-input pay-item-name" placeholder="例: 食事手当" value="'+(name||'')+'" style="margin:0;">';
  row1.appendChild(nameDiv);

  // 金額
  var amtDiv = document.createElement('div');
  amtDiv.innerHTML = '<label class="pi-label">金額（円）</label><input type="number" class="form-input pay-item-amount" placeholder="0" value="'+(amount||0)+'" min="0" style="margin:0;">';
  row1.appendChild(amtDiv);

  // 表示区分
  var catDiv = document.createElement('div');
  catDiv.innerHTML = '<label class="pi-label">表示区分</label><select class="form-input pay-item-category" style="margin:0;">' +
    '<option value="attendance"'+(cat==='attendance'?' selected':'')+'>勤怠</option>' +
    '<option value="pay"'+(cat==='pay'?' selected':'')+'>支給</option>' +
    '<option value="deduction"'+(cat==='deduction'?' selected':'')+'>控除</option>' +
    '<option value="other"'+(cat==='other'?' selected':'')+'>その他</option>' +
    '</select>';
  row1.appendChild(catDiv);

  // 集計方法
  var calcDiv = document.createElement('div');
  calcDiv.innerHTML = '<label class="pi-label">集計方法</label><select class="form-input pay-item-calc-add" style="margin:0;">' +
    '<option value="add"'+(cadd==='add'?' selected':'')+'>➕ 加算</option>' +
    '<option value="sub"'+(cadd==='sub'?' selected':'')+'>➖ 減算</option>' +
    '</select>';
  row1.appendChild(calcDiv);

  // 削除ボタン（addEventListener で確実に動作）
  var delBtn = document.createElement('button');
  delBtn.className = 'btn btn-secondary';
  delBtn.style.cssText = 'padding:8px 10px;white-space:nowrap;margin-top:16px;';
  delBtn.textContent = '🗑️';
  delBtn.type = 'button';
  delBtn.addEventListener('click', function(){ div.remove(); });
  row1.appendChild(delBtn);

  div.appendChild(row1);

  // 2行目：課税・賃金・報酬・月次変動
  var row2 = document.createElement('div');
  row2.style.cssText = 'display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:8px;';
  row2.innerHTML =
    '<div><label class="pi-label">課税（所得税）</label><select class="form-input pay-item-tax-type" style="margin:0;font-size:.75rem;">' +
      '<option value="taxable"'+(ttax==='taxable'?' selected':'')+'>課税</option>' +
      '<option value="nontaxable"'+(ttax==='nontaxable'?' selected':'')+'>非課税</option>' +
    '</select></div>' +
    '<div><label class="pi-label">賃金（労働保険）</label><select class="form-input pay-item-wage-type" style="margin:0;font-size:.75rem;">' +
      '<option value="wage"'+(twage==='wage'?' selected':'')+'>賃金に含める</option>' +
      '<option value="nonwage"'+(twage==='nonwage'?' selected':'')+'>賃金に含めない</option>' +
    '</select></div>' +
    '<div><label class="pi-label">報酬（社会保険）</label><select class="form-input pay-item-salary-type" style="margin:0;font-size:.75rem;">' +
      '<option value="included"'+(tsal==='included'?' selected':'')+'>報酬に含める</option>' +
      '<option value="excluded"'+(tsal==='excluded'?' selected':'')+'>報酬に含めない</option>' +
    '</select></div>' +
    '<div><label class="pi-label">月次変動</label><select class="form-input pay-item-salary-fixed" style="margin:0;font-size:.75rem;">' +
      '<option value="fixed"'+(tfixed==='fixed'?' selected':'')+'>固定（変更なし）</option>' +
      '<option value="variable"'+(tfixed==='variable'?' selected':'')+'>月次変動（毎月入力）</option>' +
    '</select></div>';
  div.appendChild(row2);
  wrap.appendChild(div);
}

// ============================================================
// 雇用保険料率管理
// ============================================================
async function loadEmpInsRateTable() {
  var rows = await DB.getEmpInsRates();
  var tbody = document.getElementById('empInsTableBody');
  if (!tbody) return;
  tbody.innerHTML = '';
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">データがありません</td></tr>';
    return;
  }
  rows.forEach(function(r) {
    var empRate  = (r.employee_numerator / r.employee_denominator * 100).toFixed(3) + '%';
    var erRate   = (r.employer_numerator  / r.employer_denominator  * 100).toFixed(3) + '%';
    var totalNum = (parseFloat(r.employee_numerator)||0) + (parseFloat(r.employer_numerator)||0);
    var totalRate = (totalNum / (r.employee_denominator||1000) * 100).toFixed(3) + '%';
    var tr = document.createElement('tr');
    tr.innerHTML =
      '<td><strong>' + r.category + '</strong></td>' +
      '<td style="font-size:.8rem;">' + (r.fiscal_year||'-') + '</td>' +
      '<td>' + r.employee_numerator + '/' + r.employee_denominator + '（' + empRate + '）</td>' +
      '<td>' + r.employer_numerator + '/' + r.employer_denominator + '（' + erRate + '）</td>' +
      '<td><strong>' + totalNum + '/' + (r.employee_denominator||1000) + '（' + totalRate + '）</strong></td>' +
      '<td>' +
        '<button class="btn-sm btn-edit" onclick="openEmpInsEditModal(\'' + r.id + '\')">✏️</button> ' +
        '<button class="btn-sm btn-delete" onclick="deleteEmpInsRate(\'' + r.id + '\')">🗑️</button>' +
      '</td>';
    tbody.appendChild(tr);
  });
  document.getElementById('empInsTitle').textContent = '📄 雇用保険料率一覧（' + rows.length + '件）';
  openCollapsible('empInsSection');
}

function openEmpInsCsvModal() {
  document.getElementById('empInsCsvFile').value = '';
  document.getElementById('empInsCsvPreview').style.display = 'none';
  document.getElementById('empInsCsvPreviewBody').innerHTML = '';
  openModal('empInsCsvModal');
}

function openEmpInsAddModal() {
  document.getElementById('empInsEditId').value = '';
  document.getElementById('empInsCategory').value = '一般の事業';
  document.getElementById('empInsYear').value = '令和8年度（2026.4〜2027.3）';
  document.getElementById('empInsEmployee').value = '';
  document.getElementById('empInsEmployeeDenom').value = '1000';
  document.getElementById('empInsEmployer').value = '';
  document.getElementById('empInsEmployerDenom').value = '1000';
  openModal('empInsAddModal');
}

async function openEmpInsEditModal(id) {
  var rows = await DB.getEmpInsRates();
  var r = rows.find(function(x){ return x.id === id; });
  if (!r) return;
  document.getElementById('empInsEditId').value = r.id;
  document.getElementById('empInsCategory').value = r.category;
  document.getElementById('empInsYear').value = r.fiscal_year || '';
  document.getElementById('empInsEmployee').value = r.employee_numerator;
  document.getElementById('empInsEmployeeDenom').value = r.employee_denominator || 1000;
  document.getElementById('empInsEmployer').value = r.employer_numerator;
  document.getElementById('empInsEmployerDenom').value = r.employer_denominator || 1000;
  openModal('empInsAddModal');
}

async function saveEmpInsRate() {
  var id  = document.getElementById('empInsEditId').value;
  var row = {
    category:             document.getElementById('empInsCategory').value,
    fiscal_year:          document.getElementById('empInsYear').value.trim(),
    employee_numerator:   parseFloat(document.getElementById('empInsEmployee').value) || 0,
    employee_denominator: parseInt(document.getElementById('empInsEmployeeDenom').value) || 1000,
    employer_numerator:   parseFloat(document.getElementById('empInsEmployer').value) || 0,
    employer_denominator: parseInt(document.getElementById('empInsEmployerDenom').value) || 1000,
  };
  if (id) row.id = id;
  await DB.saveEmpInsRate(row);
  closeModal('empInsAddModal');
  showToast('雇用保険料率を保存しました');
  loadEmpInsRateTable();
}

async function deleteEmpInsRate(id) {
  if (!confirmAction('この料率データを削除しますか？')) return;
  await DB.deleteEmpInsRate(id);
  showToast('削除しました');
  loadEmpInsRateTable();
}

var empInsCsvParsed = [];
function previewEmpInsCsv() {
  var file = document.getElementById('empInsCsvFile').files[0];
  if (!file) return;
  var reader = new FileReader();
  reader.onload = function(e) {
    var lines = e.target.result.split('\n').filter(function(l){ return l.trim(); });
    empInsCsvParsed = [];
    var tbody = document.getElementById('empInsCsvPreviewBody');
    tbody.innerHTML = '';
    // ヘッダー行スキップ
    var firstCol = lines[0].split(',')[0].trim().replace(/"/g,'');
    var dl = isNaN(parseInt(firstCol)) ? lines.slice(1) : lines;
    dl.forEach(function(line) {
      var cols = line.split(',').map(function(c){ return c.trim().replace(/"/g,''); });
      if (cols.length < 4) return;
      var category = cols[0];
      var fiscal_year = cols[1] || '';
      var emp_num  = parseFloat(cols[2]) || 0;
      var emp_den  = parseInt(cols[3]) || 1000;
      var er_num   = parseFloat(cols[4]) || 0;
      var er_den   = parseInt(cols[5]) || 1000;
      if (!category) return;
      empInsCsvParsed.push({ category: category, fiscal_year: fiscal_year, employee_numerator: emp_num, employee_denominator: emp_den, employer_numerator: er_num, employer_denominator: er_den });
      var empRate = (emp_num/emp_den*100).toFixed(3)+'%';
      var erRate  = (er_num/er_den*100).toFixed(3)+'%';
      var tr = document.createElement('tr');
      tr.innerHTML = '<td>'+category+'</td><td style="font-size:.78rem;">'+fiscal_year+'</td><td>'+emp_num+'/'+emp_den+'（'+empRate+'）</td><td>'+er_num+'/'+er_den+'（'+erRate+'）</td><td>'+((emp_num+er_num)/emp_den*100).toFixed(3)+'%</td>';
      tbody.appendChild(tr);
    });
    document.getElementById('empInsCsvPreview').style.display = 'block';
    document.getElementById('empInsCsvCount').textContent = empInsCsvParsed.length + '件読み込み済み';
  };
  reader.readAsText(file, 'UTF-8');
}

async function importEmpInsCsv() {
  if (!empInsCsvParsed.length) { showToast('データがありません', 'error'); return; }
  if (!confirmAction(empInsCsvParsed.length + '件で雇用保険料率を上書きしますか？')) return;
  await DB.replaceEmpInsRates(empInsCsvParsed);
  closeModal('empInsCsvModal');
  showToast('雇用保険料率をインポートしました');
  loadEmpInsRateTable();
  // config.js の EMP_INS_RATE_EMPLOYEE も自動更新
  var general = empInsCsvParsed.find(function(r){ return r.category === '一般の事業'; });
  if (general) {
    EMP_INS_RATE_EMPLOYEE = general.employee_numerator / general.employee_denominator;
    showToast('雇用保険料率を自動更新: 労働者 ' + general.employee_numerator + '/' + general.employee_denominator, 'success');
  }
}

function downloadEmpInsCsvTemplate() {
  var csv = '事業区分,適用年度,労働者負担（分子）,労働者負担（分母）,事業主負担（分子）,事業主負担（分母）\n';
  csv += '一般の事業,令和8年度（2026.4〜2027.3）,5,1000,8.5,1000\n';
  csv += '農林水産・清酒製造の事業,令和8年度（2026.4〜2027.3）,6,1000,9.5,1000\n';
  csv += '建設の事業,令和8年度（2026.4〜2027.3）,6,1000,10.5,1000\n';
  var blob = new Blob(['\uFEFF' + csv], {type:'text/csv;charset=utf-8;'});
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = '雇用保険料率テンプレート.csv';
  a.click();
}

// 打刻モーダルの昼休憩トグル
function setAttendanceLunch(on){
  document.getElementById('attendanceLunchBreak').checked = !!on;
  toggleAttendanceLunch();
}
function toggleAttendanceLunch(){
  var chk = document.getElementById('attendanceLunchBreak').checked;
  document.getElementById('attendanceLunchFields').style.display = chk ? 'block' : 'none';
  var y = document.getElementById('lunchChoiceYes'), n = document.getElementById('lunchChoiceNo');
  if(y) y.classList.toggle('active', chk);
  if(n) n.classList.toggle('active', !chk);
  updateAttendanceLunchPreview();
}

function updateAttendanceLunchPreview(){
  var start = document.getElementById('attendanceLunchStart').value;
  var end   = document.getElementById('attendanceLunchEnd').value;
  var prev  = document.getElementById('attendanceLunchPreview');
  if(start && end){
    var mins = timeToMinutes(end) - timeToMinutes(start);
    prev.textContent = '控除時間：' + (mins > 0 ? Math.floor(mins/60)+'時間'+mins%60+'分' : '-');
  }
}

// 家族構成から扶養人数を自動計算（国税庁・源泉徴収税額表ルール）
function calcDependents(){
  var spouse       = document.getElementById('familySpouse').value;
  var over16       = parseInt(document.getElementById('familyOver16').value)||0;
  var under16      = parseInt(document.getElementById('familyUnder16').value)||0;
  var disabled     = parseInt(document.getElementById('familyDisabled').value)||0;
  var cohabDis     = parseInt(document.getElementById('familyCohabDisabled').value)||0;
  var selfDisabled = document.getElementById('selfDisabled').checked;
  var selfWidow    = document.getElementById('selfWidow').checked;
  var selfSingle   = document.getElementById('selfSingleParent').checked;
  var selfStudent  = document.getElementById('selfStudent').checked;

  // 扶養人数の計算（国税庁ルール）
  var count = 0;
  // 配偶者（源泉控除対象のみ）
  if(spouse === 'dependent') count++;
  // 16歳以上の扶養親族
  count += over16;
  // 扶養親族のうち障害者（1人につき+1）
  count += disabled;
  // 同居特別障害者（1人につき+2）
  count += cohabDis * 2;
  // 本人区分（各1人加算）
  if(selfDisabled) count++;
  if(selfWidow)    count++;
  if(selfSingle)   count++;
  if(selfStudent)  count++;

  document.getElementById('staffDependents').value = count;

  // プレビュー
  var desc = [];
  if(spouse==='dependent')    desc.push('配偶者（控除対象）+1');
  if(spouse==='non_dependent')desc.push('配偶者（控除対象外）');
  if(over16>0)    desc.push('扶養親族 '+over16+'人 +'+over16);
  if(under16>0)   desc.push('16歳未満の子 '+under16+'人（加算なし）');
  if(disabled>0)  desc.push('扶養親族の障害者 '+disabled+'人 +'+disabled);
  if(cohabDis>0)  desc.push('同居特別障害者 '+cohabDis+'人 +'+(cohabDis*2));
  if(selfDisabled)desc.push('本人：障害者 +1');
  if(selfWidow)   desc.push('本人：寡婦 +1');
  if(selfSingle)  desc.push('本人：ひとり親 +1');
  if(selfStudent) desc.push('本人：勤労学生 +1');

  var preview = document.getElementById('dependentsPreview');
  if(preview){
    preview.innerHTML = '<strong>扶養親族等の人数：' + count + '人</strong><br>' +
      '<span style="font-size:.75rem;font-weight:400;">' + (desc.length ? desc.join('　') : '基本0人') + '</span>';
  }
}

// 雇用保険番号の自動ハイフン挿入（XXXX-XXXXXX-X）
function formatEmpInsNumber(input){
  var v = input.value.replace(/[^0-9]/g,'');
  if(v.length > 4) v = v.slice(0,4) + '-' + v.slice(4);
  if(v.length > 11) v = v.slice(0,11) + '-' + v.slice(11,12);
  input.value = v;
}

// 基礎年金番号の自動ハイフン挿入
function formatPensionNumber(input){
  var v = input.value.replace(/[^0-9]/g,'');
  if(v.length > 4) v = v.slice(0,4) + '-' + v.slice(4,10);
  input.value = v;
}

function toggleOfficerCommute(){
  var type = document.getElementById('staffType').value;
  var psType = document.getElementById('staffPayslipType') ? document.getElementById('staffPayslipType').value : '';
  var isOfficer = (type === 'officer' || psType === 'officer');
  var row = document.getElementById('officerCommuteFixedRow');
  if(row) row.style.display = isOfficer ? 'block' : 'none';
}

function toggleLunchBreak(){
  document.getElementById('lunchBreakFields').style.display=document.getElementById('staffLunchBreak').checked?'block':'none';
}

// ============================================================
// 月次変動入力
// ============================================================

// 月次データのキー生成
function monthlyKey(year, month, staffId) {
  return year + '-' + String(month).padStart(2,'0') + '-' + staffId;
}

// 月次データ取得
async function getMonthlyInput(year, month, staffId) {
  // 常にFirestoreから最新データを取得
  try {
    var db = getDB();
    if (db) {
      var snap = await db.collection('monthly_inputs').doc(monthlyKey(year, month, staffId)).get();
      if (snap.exists) return snap.data();
    }
  } catch(e) { console.error('[monthly] error:', e); }
  // Firestore失敗時はlocalStorageを参照
  var key = 'monthly_' + monthlyKey(year, month, staffId);
  var stored = localStorage.getItem(key);
  if (stored) {
    return JSON.parse(stored);
  }
  return { work_days: null, variable_items: [] };
}

// 月次データ保存
async function saveMonthlyInputData(year, month, staffId, data) {
  var key = 'monthly_' + monthlyKey(year, month, staffId);
  localStorage.setItem(key, JSON.stringify(data));
  try {
    var db = getDB();
    if (db) await db.collection('monthly_inputs').doc(monthlyKey(year, month, staffId)).set(data);
  } catch(e) { console.warn('monthly input save error:', e); }
}

// 月次入力モーダルを開く
async function openMonthlyInputModal() {
  var year  = parseInt(document.getElementById('payrollYear').value);
  var month = parseInt(document.getElementById('payrollMonth').value);
  var staff = await DB.getStaff();
  // 常に最新の設定を取得（キャッシュをクリア）
  _payslipSettings = null;
  var settings = await getPayslipSettings();

  // 変動賃金項目を種別ごとに収集（wage_fixed==='variable' のもの）
  function getVarItems(psType) {
    var key = psType==='officer'?'pay_items_officer':psType==='employee'?'pay_items_employee':'pay_items_hourly';
    return (settings[key]||[]).filter(function(item){ return item.wage_fixed==='variable'; });
  }
  // 時給スタッフの全支給項目（固定・変動問わず金額入力可能）
  function getAllPayItems(psType) {
    var key = psType==='officer'?'pay_items_officer':psType==='employee'?'pay_items_employee':'pay_items_hourly';
    return (settings[key]||[]);
  }

  var html = '<div style="overflow-y:auto;max-height:62vh;"><table class="data-table" style="font-size:.78rem;">';
  html += '<thead><tr style="background:var(--surface2);">';
  html += '<th style="min-width:80px;">氏名</th><th>種別</th>';
  html += '<th>出勤日数</th>';
  html += '<th>時間数<br><span style="font-size:.68rem;font-weight:400;">（時給のみ・空欄＝打刻の合計を使う／有休の時間は含めない：有休手当は自動で計算）</span></th>';
  html += '<th>変動手当（円）</th>';
  // 有休時間列は有休管理から自動取得するため非表示
  html += '<th>備考</th></tr></thead><tbody>';

  staff = staff.filter(function(x){ return isEmployedInMonth(x, year, month); });
  var _miRecords = await DB.getAttendance({year:year, month:month});
  for (var i=0; i<staff.length; i++) {
    var s = staff[i];
    var psType = s.payslip_type || s.type;
    var monthly = await getMonthlyInput(year, month, s.id);
    var varItems = getVarItems(psType);
    var rowBg = psType==='officer'?'#fffbe6':psType==='employee'?'#f0f8ff':'#fff';

    html += '<tr style="background:'+rowBg+';">';
    html += '<td><strong>'+s.name+'</strong></td>';
    html += '<td><span class="badge badge-type">'+staffTypeLabel(s.type)+'</span></td>';

    // 出勤日数：役員のみ入力可、それ以外は自動
    if (psType==='officer') {
      html += '<td><input type="number" class="form-input mi-workdays" data-staff="'+s.id+'" '+
        'placeholder="例:20" min="0" max="31" value="'+(monthly.work_days!=null?monthly.work_days:'')+'" '+
        'style="margin:0;width:72px;text-align:center;"></td>';
    } else {
      html += '<td style="text-align:center;color:var(--text-muted);font-size:.75rem;">自動</td>';
    }

    // 時間数：時給スタッフのみ入力可（時間と分を別欄）
    if (s.type==='hourly') {
      var mTotal = getMonthlyWorkMinutes(monthly);
      var hHour = '', hMin = '';
      if(mTotal!==null){ hHour = Math.floor(mTotal / 60); hMin = mTotal % 60; }
      html += '<td style="white-space:nowrap;min-width:160px;">'+
        '<input type="number" class="form-input mi-workhours-h" data-staff="'+s.id+'" '+
        'placeholder="時間" min="0" value="'+hHour+'" '+
        'style="margin:0;width:70px;text-align:center;display:inline-block;font-size:.9rem;">'+
        '<span style="margin:0 4px;font-weight:700;">時</span>'+
        '<input type="number" class="form-input mi-workhours-m" data-staff="'+s.id+'" '+
        'placeholder="分" min="0" max="59" value="'+hMin+'" '+
        'style="margin:0;width:60px;text-align:center;display:inline-block;font-size:.9rem;">'+
        '<span style="margin-left:4px;font-weight:700;">分</span>'+
        '<div style="font-size:.7rem;color:var(--text-muted);margin-top:4px;line-height:1.5;">打刻の合計：<strong>'+formatWorkTime(sumClockedMinutes(s,_miRecords))+'</strong>'+
        (mTotal!==null?'<br><a href="#" onclick="clearMonthlyHours(\''+s.id+'\');return false;" style="color:#d97706;font-weight:700;">✕ 空欄に戻して打刻の合計を使う</a>':'')+
        '</div>'+
        '</td>';
    } else {
      html += '<td style="text-align:center;color:var(--text-muted);font-size:.75rem;">-</td>';
    }

    // 変動手当：時給スタッフは全支給項目を表示、それ以外は変動賃金項目のみ
    var dispItems = (s.type==='hourly') ? getAllPayItems(psType) : varItems;
    if (dispItems.length > 0) {
      var varHtml = '';
      dispItems.forEach(function(item) {
        var found = (monthly.variable_items||[]).find(function(x){return x.name===item.name;});
        // 固定項目は金額を薄く表示、変動項目は通常表示
        var isFixed = item.wage_fixed !== 'variable';
        varHtml += '<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">'+
          '<span style="font-size:.72rem;color:var(--text-muted);white-space:nowrap;">'+item.name+
          (isFixed?'<span style="font-size:.65rem;color:#aaa;">固定</span>':'')+'</span>'+
          '<input type="number" class="form-input mi-varitem" '+
          'data-staff="'+s.id+'" data-item="'+item.name+'" '+
          'placeholder="'+(isFixed?(item.amount||0):'0')+'" min="0" '+
          'value="'+(found?found.amount:(isFixed?'':''  ))+'" '+
          'style="margin:0;width:90px;text-align:right;'+(isFixed?'background:#f8f8f8;':'')+'"'+
          '></div>';
      });
      html += '<td>'+varHtml+'</td>';
    } else {
      html += '<td style="text-align:center;color:var(--text-muted);font-size:.75rem;">設定なし</td>';
    }

    // 有休時間は有休管理から自動取得（月次入力欄は使用しない）

    // 備考
    html += '<td><input type="text" class="form-input mi-note" data-staff="'+s.id+'" '+
      'placeholder="備考" value="'+(monthly.note||'')+'" style="margin:0;min-width:100px;"></td>';
    html += '</tr>';
  }

  html += '</tbody></table></div>';
  html += '<div style="margin-top:10px;padding:10px 14px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;font-size:.75rem;line-height:1.7;">';
  html += '💡 <strong>出勤日数</strong>：役員のみ手動入力（他は打刻データから自動）<br>';
  html += '💡 <strong>時間数</strong>：時給スタッフのみ。入力すると打刻の代わりにこの時間で計算<br>';
  html += '💡 <strong>変動手当</strong>：⚙️明細設定で「固定賃金」を「変動賃金」にした項目が表示';
  html += '</div>';

  document.getElementById('monthlyInputContent').innerHTML = html;
  document.getElementById('monthlyInputModal').dataset.year  = year;
  document.getElementById('monthlyInputModal').dataset.month = month;
  openModal('monthlyInputModal');
}

// 月次入力を保存
function clearMonthlyHours(staffId){
  var m = document.getElementById('monthlyInputModal');
  m.querySelectorAll('.mi-workhours-h[data-staff="'+staffId+'"], .mi-workhours-m[data-staff="'+staffId+'"]').forEach(function(el){ el.value=''; });
  showToast('保存すると打刻の合計で計算します');
}

async function saveMonthlyInput() {
  var year  = parseInt(document.getElementById('monthlyInputModal').dataset.year);
  var month = parseInt(document.getElementById('monthlyInputModal').dataset.month);
  var modal = document.getElementById('monthlyInputModal');

  // スタッフIDを収集
  var staffIds = new Set();
  modal.querySelectorAll('[data-staff]').forEach(function(el){ staffIds.add(el.dataset.staff); });

  for (var staffId of staffIds) {
    var workDaysEl = modal.querySelector('.mi-workdays[data-staff="'+staffId+'"]');
    var workDays = workDaysEl ? (workDaysEl.value !== '' ? parseInt(workDaysEl.value) : null) : null;
    var workHoursHEl = modal.querySelector('.mi-workhours-h[data-staff="'+staffId+'"]');
    var workHoursMEl = modal.querySelector('.mi-workhours-m[data-staff="'+staffId+'"]');
    var workHours = null;
    if(workHoursHEl && (workHoursHEl.value!=='' || (workHoursMEl&&workHoursMEl.value!==''))){
      var wH = workHoursHEl.value!=='' ? parseInt(workHoursHEl.value)||0 : 0;
      var wM = workHoursMEl && workHoursMEl.value!=='' ? parseInt(workHoursMEl.value)||0 : 0;
      workHours = wH * 60 + wM; // 分単位
    }
    var leaveHours = null; // 有休時間は有休管理から取得するため月次入力では保存しない

    var varItems = [];
    modal.querySelectorAll('.mi-varitem[data-staff="'+staffId+'"]').forEach(function(el){
      // 空欄は保存しない（固定項目はデフォルト値を使用）
      if (el.value !== '') varItems.push({ name: el.dataset.item, amount: parseInt(el.value)||0 });
    });

    var noteEl = modal.querySelector('.mi-note[data-staff="'+staffId+'"]');
    var note = noteEl ? noteEl.value.trim() : '';

    await saveMonthlyInputData(year, month, staffId, {
      work_days: workDays,
      work_minutes: workHours,   // 勤務時間（分）
      work_hours: null,          // 旧形式は使わない
      leave_hours: leaveHours,
      variable_items: varItems,
      note: note
    });
  }

  closeModal('monthlyInputModal');
  showToast('月次入力を保存しました');
  await loadPayrollSummary();
}

function _uid(){return Date.now().toString(36)+Math.random().toString(36).slice(2);}
