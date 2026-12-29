/* LaCorte — administrador. Funções exclusivas e layout aprovado. */
let adminHistoryLimit = 20;
let adminReportFilters = { period: "month", start: "", end: "" };

function summarizeAdminProductSales(completedRows, itemsByQueue, standaloneSales=[]){
  const totals = {quantity:0,grossCents:0,netCents:0,byProduct:Object.create(null)};
  const toCents = value => Math.round((Number(value) || 0) * 100);
  function addItem(item, gross, net, quantity){
    const name = String(item.product_name_snapshot || item.product_name || "Produto sem nome");
    const product = totals.byProduct[name] || (totals.byProduct[name] = {
      label:name,quantity:0,grossCents:0,netCents:0
    });
    product.quantity += quantity;
    product.grossCents += gross;
    product.netCents += net;
    totals.quantity += quantity;
    totals.grossCents += gross;
    totals.netCents += net;
  }
  (completedRows || []).forEach(function(row){
    const rowGross = Math.max(0,toCents(row.gross_amount ?? row.total_amount ?? 0));
    const discount = Math.max(0,toCents(row.discount_amount || 0));
    const netFactor = rowGross > 0 ? Math.max(0,rowGross-discount) / rowGross : 0;
    let productGross = 0;
    (itemsByQueue[row.id] || []).forEach(function(item){
      const quantity = Number(item.quantity) || 0;
      if(!Number.isInteger(quantity) || quantity < 1) return;
      const gross = Math.max(0,toCents(item.line_total ?? Number(item.unit_price || 0) * quantity));
      const net = Math.round((productGross + gross) * netFactor) - Math.round(productGross * netFactor);
      productGross += gross;
      addItem(item,gross,net,quantity);
    });
  });
  standaloneSales.forEach(sale=>{
    const amount=toCents(sale.total_amount);
    addItem(sale,amount,amount,Number(sale.quantity));
  });
  const items = Object.keys(totals.byProduct).map(function(name){
    const item = totals.byProduct[name];
    return {label:item.label,quantity:item.quantity,gross:item.grossCents/100,net:item.netCents/100};
  }).sort(function(a,b){return b.quantity-a.quantity || b.gross-a.gross || a.label.localeCompare(b.label,"pt-BR");});
  return {quantity:totals.quantity,gross:totals.grossCents/100,net:totals.netCents/100,items};
}

const productSaleDay = new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"});
async function openStandaloneProductSaleEditor(sale, barbers, refresh){
  if(state.role!=="admin" || sale.settlement_id || content.querySelector(".payment-dialog-backdrop")) return;
  const previousFocus=document.activeElement;
  const overlay=document.createElement("div");
  overlay.className="payment-dialog-backdrop";
  const form=document.createElement("form");
  form.className="payment-dialog admin-form";
  form.setAttribute("role","dialog"); form.setAttribute("aria-modal","true");
  const title=document.createElement("h3"); title.textContent="Corrigir barbeiro da venda"; form.append(title);
  const summary=document.createElement("p"); summary.textContent=sale.customer_name+" • "+sale.quantity+"× "+sale.product_name+" • "+money(Number(sale.total_amount)); form.append(summary);
  const label=document.createElement("label"); label.textContent="Barbeiro responsável";
  const select=document.createElement("select"); select.required=true;
  (barbers||[]).filter(b=>b.active||b.id===sale.barber_id).forEach(b=>{const o=document.createElement("option");o.value=b.id;o.textContent=b.name;select.append(o);});
  if(![...select.options].some(o=>o.value===sale.barber_id)){const o=document.createElement("option");o.value=sale.barber_id||"";o.textContent="Responsável atual";select.append(o);}
  select.value=sale.barber_id||""; label.append(select); form.append(label);
  const error=document.createElement("p"); error.setAttribute("role","alert"); form.append(error);
  const actions=document.createElement("div"); actions.className="actions";
  const cancel=document.createElement("button"); cancel.type="button"; cancel.className="btn btn-secondary"; cancel.textContent="Voltar";
  const save=document.createElement("button"); save.type="submit"; save.className="btn btn-primary"; save.textContent="Salvar alterações";
  actions.append(cancel,save); form.append(actions); overlay.append(form); content.append(overlay);
  const close=()=>{overlay.remove();if(previousFocus?.isConnected)previousFocus.focus();};
  cancel.onclick=close; cancel.focus();
  form.onsubmit=async event=>{event.preventDefault();if(!select.value){error.textContent="Selecione o barbeiro responsável.";return;}
    select.disabled=cancel.disabled=save.disabled=true; error.textContent="Salvando...";
    try{const result=await db.rpc("lacorte_edit_product_sale_barber",{p_sale_id:sale.id,p_barber_id:select.value});if(result.error)throw result.error;close();refresh();}
    catch(e){error.textContent="Não foi possível salvar: "+e.message;select.disabled=cancel.disabled=save.disabled=false;}
  };
}
async function loadStandaloneProductSales(range, barberId){
  const sales = [];
  const pageSize = 500;
  const start = range.start + "T00:00:00-03:00";
  const end = reportShiftDate(range.end, 1) + "T00:00:00-03:00";
  for(let offset=0;;offset+=pageSize){
    const query = db.from("lacorte_product_sales")
      .select("id,customer_name,product_name,product_code,quantity,unit_price,total_amount,payment_method,created_at,barber_id,commission_amount,settlement_id")
      .gte("created_at", start).lt("created_at", end)
      .order("created_at", {ascending:false}).order("id", {ascending:false});
    const result = await (barberId ? query.eq("barber_id",barberId) : query).range(offset, offset+pageSize-1);
    if(result.error) throw result.error;
    sales.push(...result.data);
    if(result.data.length < pageSize) return sales;
  }
}

async function openCompletedAppointmentEditor(row, items, products, payments, refresh){
  if(state.role !== "admin" || content.querySelector(".payment-dialog-backdrop")) return;
  const previousFocus = document.activeElement;
  const overlay = document.createElement("div");
  overlay.className = "payment-dialog-backdrop";
  overlay.innerHTML = `<form class="payment-dialog admin-form" role="dialog" aria-modal="true" aria-labelledby="completed-edit-title">
    <h3 id="completed-edit-title">Editar atendimento #${Number(queueTicketNumber(row))}</h3>
    <fieldset disabled data-edit-fields>
      <label>Barbeiro responsável<select name="barber" required data-edit-barber></select></label>
      <legend>Serviços</legend><div data-edit-services></div>
      <button type="button" class="btn btn-secondary" data-add-service>Adicionar serviço</button>
      <legend>Produtos</legend><div data-edit-products></div>
      <button type="button" class="btn btn-secondary" data-add-product>Adicionar produto</button>
      <p data-product-total></p>
      <label>Desconto (R$)<input name="discount" type="number" min="0" max="99999999.99" step="0.01" required></label>
      <p>Total do atendimento <strong data-edit-total></strong></p>
      <p>Informe quanto foi recebido em cada forma de pagamento.</p>
      <div class="payment-split-fields" data-edit-payments></div>
    </fieldset>
    <p role="alert" data-edit-error></p>
    <div class="actions"><button type="button" class="btn btn-secondary" data-edit-close>Voltar</button>
    <button type="submit" class="btn btn-primary" disabled>Salvar</button></div>
  </form>`;
  content.append(overlay);
  const form = overlay.querySelector("form");
  const fields = form.querySelector("[data-edit-fields]");
  const services = form.querySelector("[data-edit-services]");
  const back = form.querySelector("[data-edit-close]");
  const save = form.querySelector("[type=submit]");
  const errorMessage = form.querySelector("[data-edit-error]");
  let barberSelect;
  const close = () => { overlay.remove(); if(previousFocus?.isConnected) previousFocus.focus(); };
  back.onclick = close;
  back.focus();
  overlay.addEventListener("keydown", event => {
    if(event.key === "Escape" && !back.disabled){ event.preventDefault(); close(); }
    if(event.key !== "Tab") return;
    const focusable = [...form.querySelectorAll("button,input,select")].filter(el => !el.matches(":disabled"));
    const first = focusable[0], last = focusable.at(-1);
    if(event.shiftKey && document.activeElement === first){ event.preventDefault(); last.focus(); }
    if(!event.shiftKey && document.activeElement === last){ event.preventDefault(); first.focus(); }
  });
  const cents = value => Math.round((Number(value) || 0) * 100);
  const existingProductCents = products.reduce((sum, item) => sum + cents(item.line_total), 0);
  const productLines = form.querySelector("[data-edit-products]");
  let addedProducts = [];
  if(products.length) form.querySelector("[data-product-total]").textContent = "Produtos já lançados: " + money(existingProductCents / 100);
  const discount = form.elements.discount;
  discount.value = Number(row.discount_amount || 0).toFixed(2);
  const methods = ["pix","dinheiro","debito","credito"];
  const paid = payments.length ? payments : [{payment_method:row.payment_method, amount:row.total_amount}];
  const paymentFields = form.querySelector("[data-edit-payments]");
  paymentFields.innerHTML = methods.map(method => {
    const amount = paid.filter(line => String(line.payment_method || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"") === method).reduce((sum, line) => sum + cents(line.amount), 0);
    return `<label>${safe(barberPaymentLabels[method])} (R$)<input data-method="${method}" type="number" min="0" max="99999999.99" step="0.01" value="${(amount/100).toFixed(2)}"></label>`;
  }).join("");
  const paymentInputs = [...paymentFields.querySelectorAll("input")];

  const updateTotal = () => {
    const serviceCents = [...services.querySelectorAll("input")].reduce((sum, input) => sum + cents(input.value), 0);
    const addedProductCents = [...productLines.querySelectorAll("[data-product-line]")].reduce((sum,line)=>sum+cents(line.querySelector("[data-product-quantity]").value)*cents(line.querySelector("[data-product-select]").selectedOptions[0]?.dataset.price||0)/100,0);
    const total = serviceCents + existingProductCents + addedProductCents - cents(discount.value);
    form.querySelector("[data-edit-total]").textContent = money(total / 100);
    return total;
  };
  form.addEventListener("input", updateTotal);
  try {
    const result = await db.from("services").select("id,name,price").eq("active",true).order("name");
    if(result.error) throw result.error;
    if(!overlay.isConnected) return;
    const catalog = result.data || [];
    const productResult = await db.from("lacorte_products").select("id,name,sku,price,stock_quantity").eq("active",true).gt("stock_quantity",0).order("name");
    if(productResult.error) throw productResult.error;
    const productCatalog = productResult.data || [];
    const barberResult = await db.from("barbers").select("id,name,active").order("name");
    if(barberResult.error) throw barberResult.error;
    barberSelect = form.querySelector("[data-edit-barber]");
    const availableBarbers = (barberResult.data || []).filter(barber => barber.active || barber.id === row.barber_id);
    barberSelect.innerHTML = availableBarbers.map(barber => `<option value="${safe(barber.id)}">${safe(barber.name)}${barber.active ? "" : " (inativo — atual)"}</option>`).join("");
    if(!availableBarbers.some(barber => barber.id === row.barber_id)) throw new Error("O barbeiro atual não foi encontrado.");
    barberSelect.value = row.barber_id;
    function addService(item){
      const line = document.createElement("div");
      line.dataset.itemId = item?.id || "";
      const options = catalog.filter(service => service.id !== item?.service_id);
      line.innerHTML = `<label>Serviço<select required>
        ${item ? `<option value="${safe(item.service_id)}">${safe(item.service_name)}</option>` : '<option value="">Escolha um serviço</option>'}
        ${options.map(service => `<option value="${safe(service.id)}">${safe(service.name)}</option>`).join("")}
        </select></label>
        <label>Valor do serviço (R$)<input type="number" min="0" max="99999999.99" step="0.01" required value="${item ? Number(item.unit_price).toFixed(2) : ""}"></label>
        <button type="button" class="btn btn-secondary">Remover serviço</button>`;
      const select = line.querySelector("select");
      const price = line.querySelector("input");
      select.onchange = () => {
        const newPrice = select.value === item?.service_id ? item.unit_price : catalog.find(service => service.id === select.value)?.price;
        price.value = newPrice == null ? "" : Number(newPrice).toFixed(2);
        updateTotal();
      };
      line.querySelector("button").onclick = () => { line.remove(); addButton.focus(); updateTotal(); };
      services.append(line);
      return select;
    }
    const addButton = form.querySelector("[data-add-service]");
    items.forEach(addService);
    addButton.onclick = () => addService().focus();
    const addProductButton = form.querySelector("[data-add-product]");
    function addProduct(){
      if(!productCatalog.length){ errorMessage.textContent="Não há produtos ativos com estoque disponível."; return; }
      const line=document.createElement("div");
      line.dataset.productLine="true";
      line.innerHTML=`<label>Produto<select data-product-select required><option value="">Selecione um produto</option>${productCatalog.map(p=>`<option value="${safe(p.id)}" data-price="${Number(p.price)}" data-stock="${Number(p.stock_quantity)}">${safe(p.name)} — ${safe(p.sku||"sem código")} (estoque: ${Number(p.stock_quantity)})</option>`).join("")}</select></label>
        <label>Quantidade<input data-product-quantity type="number" min="1" max="99" step="1" value="1" required></label>
        <span data-product-line-total></span><button type="button" class="btn btn-secondary">Remover produto</button>`;
      const select=line.querySelector("[data-product-select]");
      const quantity=line.querySelector("[data-product-quantity]");
      const recalc=()=>{
        const option=select.selectedOptions[0], price=Number(option?.dataset.price||0), stock=Number(option?.dataset.stock||0);
        quantity.max=String(Math.min(99,stock));
        if(Number(quantity.value)>stock) quantity.value=String(stock);
        line.querySelector("[data-product-line-total]").textContent=option?.value?money(price*Math.max(1,Number(quantity.value)||1)):"";
        updateTotal();
      };
      select.onchange=recalc; quantity.oninput=recalc;
      line.querySelector("button").onclick=()=>{line.remove();updateTotal();};
      productLines.append(line); select.focus();
    }
    addProductButton.onclick=addProduct;
    updateTotal();
    fields.disabled = save.disabled = false;
  } catch(error){
    errorMessage.textContent = "Não foi possível carregar o catálogo: " + error.message;
    return;
  }

  form.onsubmit = async event => {
    event.preventDefault();
    const paymentLines = paymentInputs.map(input => ({method:input.dataset.method, amount:cents(input.value)/100}))
      .filter(line => line.amount > 0);
    if(paymentInputs.reduce((sum, input) => sum + cents(input.value), 0) !== updateTotal()){
      errorMessage.textContent = "A soma dos pagamentos precisa ser igual ao total do atendimento.";
      return;
    }
    const serviceLines = [...services.children].map(line => ({
      item_id:line.dataset.itemId || null,
      service_id:line.querySelector("select").value,
      price:cents(line.querySelector("input").value)/100
    }));
    const newProductLines=[...productLines.querySelectorAll("[data-product-line]")].map(line=>({
      product_id:line.querySelector("[data-product-select]").value,
      quantity:Number(line.querySelector("[data-product-quantity]").value),
      unit_price:Number(line.querySelector("[data-product-select]").selectedOptions[0]?.dataset.price||0)
    }));
    fields.disabled = save.disabled = back.disabled = true;
    errorMessage.textContent = "";
    try {
      let editPayments=paymentLines;
      if(newProductLines.length){
        const addCents=newProductLines.reduce((sum,p)=>sum+cents(p.unit_price)*p.quantity,0);
        const baseCents=updateTotal()-addCents;
        const finalCents=paymentLines.reduce((sum,p)=>sum+cents(p.amount),0);
        let remaining=baseCents;
        editPayments=paymentLines.map((p,index)=>{
          const amount=index===paymentLines.length-1?remaining:Math.floor(cents(p.amount)*baseCents/Math.max(1,finalCents));
          remaining-=amount;
          return {method:p.method,amount:amount/100};
        }).filter(p=>p.amount>0);
      }
      const result = await db.rpc("lacorte_edit_completed_appointment", {
        p_queue_id:row.id, p_expected_edit:row.completed_edited_at,
        p_services:serviceLines, p_discount:cents(discount.value)/100, p_payments:editPayments,
        p_barber_id:barberSelect.value
      });
      if(result.error) throw result.error;
      if(newProductLines.length){
        const productSave=await db.rpc("lacorte_add_products_to_completed_appointment",{
          p_queue_id:row.id,p_products:newProductLines,p_payments:paymentLines
        });
        if(productSave.error) throw productSave.error;
      }
      close();
      refresh();
    } catch(error){
      errorMessage.textContent = "Não foi possível salvar: " + error.message;
      fields.disabled = save.disabled = back.disabled = false;
    }
  };
}

async function renderAdminReports(view="reports", target){
  if(state.role !== "admin") return;
  const embedded = target;
  target = openAdminSection(target, view, view === "history" ? "Histórico de atendimentos" : "Relatórios e faturamento",
    view === "history" ? "Consulte os atendimentos concluídos da barbearia." : "Acompanhe resultados, serviços e comissões por período.",
    "Valores financeiros incluem atendimentos concluídos e vendas avulsas de produtos.");
  const isCurrent = showAdminLoading(target, "Carregando relatórios...");
  let range;
  try {
    range = reportDateRange();
    let queueQuery = db.from("lacorte_queue")
      .select("id,customer_id,barber_id,queue_date,queue_number,group_ticket_number,group_id,participant_index,participant_name,status,total_amount,gross_amount,discount_amount,commission_percent,commission_amount,payment_method,created_at,completed_at,cancelled_at,cancel_reason,completed_edited_at")
      .gte("queue_date",range.start).lte("queue_date",range.end);
    queueQuery = view === "history" ? queueQuery.eq("status","completed") : queueQuery.neq("status","cancelled");
    const queueResult = await queueQuery.order("queue_date",{ascending:true}).order("created_at",{ascending:true});
    if(queueResult.error) throw new Error("Não foi possível consultar os atendimentos: "+queueResult.error.message);
    const standaloneSales = await loadStandaloneProductSales(range);
    const planStart = range.start + "T00:00:00-03:00";
    const planEnd = reportShiftDate(range.end, 1) + "T00:00:00-03:00";
    const planResult = await db.from("lacorte_customer_plans")
      .select("id,customer_id,plan_name,monthly_price,paid_at,payment_method,status,created_at")
      .not("paid_at","is",null).gte("paid_at",planStart).lt("paid_at",planEnd)
      .order("paid_at",{ascending:false});
    if(planResult.error) throw new Error("Não foi possível consultar as vendas de planos: "+planResult.error.message);
    const planSales = planResult.data || [];
    const rows = (queueResult.data || []).filter(row=>view==="history"?row.status==="completed":row.status!=="cancelled");
    const completedRows = rows.filter(function(row){return row.status === "completed";});
    const barberResult = await db.from("barbers").select("id,name,active").order("name");
    if(barberResult.error) throw new Error("Não foi possível consultar os barbeiros: "+barberResult.error.message);
    const customerIds = Array.from(new Set([...rows.map(function(row){return row.customer_id;}),...planSales.map(sale=>sale.customer_id)].filter(Boolean)));
    const queueIds = rows.map(function(row){return row.id;});
    const lookups = await Promise.all([
      customerIds.length ? db.from("customers").select("id,first_name,last_name,phone").in("id",customerIds) : Promise.resolve({data:[],error:null}),
      queueIds.length ? db.from("lacorte_queue_items").select("id,queue_id,service_id,service_name,unit_price").in("queue_id",queueIds).order("created_at").order("id") : Promise.resolve({data:[],error:null}),
      queueIds.length ? db.from("lacorte_queue_payments").select("queue_id,payment_method,amount").in("queue_id",queueIds) : Promise.resolve({data:[],error:null}),
      queueIds.length ? db.from("lacorte_queue_product_items").select("queue_id,product_name_snapshot,sku_snapshot,quantity,unit_price,line_total,commission_percent_snapshot").in("queue_id",queueIds) : Promise.resolve({data:[],error:null})
    ]);
    if(lookups[0].error) throw new Error("Não foi possível consultar os clientes: "+lookups[0].error.message);
    if(lookups[1].error) throw new Error("Não foi possível consultar os serviços: "+lookups[1].error.message);
    if(lookups[2].error) throw new Error("Não foi possível consultar os pagamentos: "+lookups[2].error.message);
    if(lookups[3].error) throw new Error("Não foi possível consultar os produtos vendidos: "+lookups[3].error.message);
    const barberById = {};
    (barberResult.data || []).forEach(function(barber){barberById[barber.id]=barber.name;});
    const cpfResult = view === "history" && queueIds.length ? await db.from("lacorte_completed_service_cpfs").select("queue_id,cpf").in("queue_id",queueIds) : {data:[],error:null};
    if(cpfResult.error) throw new Error("Não foi possível consultar os CPFs do histórico.");
    const cpfByQueue=Object.fromEntries((cpfResult.data||[]).map(x=>[x.queue_id,x.cpf]));
    const customerById = {};
    (lookups[0].data || []).forEach(function(customer){customerById[customer.id]=customer;});
    const itemsByQueue = {};
    (lookups[1].data || []).forEach(function(item){
      if(!itemsByQueue[item.queue_id]) itemsByQueue[item.queue_id]=[];
      itemsByQueue[item.queue_id].push(item);
    });
    const productItemsByQueue = {};
    (lookups[3].data || []).forEach(function(item){
      if(!productItemsByQueue[item.queue_id]) productItemsByQueue[item.queue_id]=[];
      productItemsByQueue[item.queue_id].push(item);
    });
    const productSales = summarizeAdminProductSales(completedRows,productItemsByQueue,standaloneSales);
    const standaloneRevenue = standaloneSales.reduce((sum,sale)=>sum+Number(sale.total_amount),0);
    const planRevenue = planSales.reduce((sum,sale)=>sum+Number(sale.monthly_price||0),0);

    const revenue = completedRows.reduce(function(sum,row){return sum+Number(row.total_amount || 0);},0) + standaloneRevenue + planRevenue;
    const grossRevenue = completedRows.reduce(function(sum,row){return sum+Number(row.gross_amount ?? row.total_amount ?? 0);},0) + standaloneRevenue + planRevenue;
    const discountTotal = completedRows.reduce(function(sum,row){return sum+Number(row.discount_amount || 0);},0);
    const commissions = completedRows.filter(row => row.barber_id !== "barbeiro-1").reduce(function(sum,row){return sum+Number(row.commission_amount || 0);},0)
      + standaloneSales.reduce((sum,sale)=>sum+Number(sale.commission_amount),0);
    const net = revenue-commissions;
    const paymentTotals = {pix:0,dinheiro:0,credito:0,debito:0};
    const normalizeReportPayment = method => { const value=String(method||"").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,""); return Object.hasOwn(paymentTotals,value)?value:null; };
    const paymentLinesByQueue = {};
    (lookups[2].data || []).forEach(function(line){(paymentLinesByQueue[line.queue_id]||(paymentLinesByQueue[line.queue_id]=[])).push(line);});
    completedRows.forEach(function(row){
      const lines=paymentLinesByQueue[row.id]||[];
      if(lines.length) lines.forEach(function(line){const method=normalizeReportPayment(line.payment_method);if(method) paymentTotals[method] += Number(line.amount||0);});
      else {const method=normalizeReportPayment(row.payment_method);if(method) paymentTotals[method] += Number(row.total_amount||0);}
    });
    for(const sale of standaloneSales){const method=normalizeReportPayment(sale.payment_method);if(method) paymentTotals[method] += Number(sale.total_amount||0);}
    for(const sale of planSales){
      const method=String(sale.payment_method||"").toLowerCase();
      const normalized=method==="pix"?"pix":method==="dinheiro"?"dinheiro":(method==="credito"||method==="crédito")?"credito":(method==="debito"||method==="débito")?"debito":null;
      if(normalized) paymentTotals[normalized]+=Number(sale.monthly_price||0);
    }
    const paymentMethodLabel = method => barberPaymentLabels[method] || method || "—";
    const paymentLabelForRow = function(row, showAmounts){
      const lines = paymentLinesByQueue[row.id] || [];
      if(!lines.length) return paymentMethodLabel(row.payment_method);
      if(!showAmounts) return [...new Set(lines.map(line=>paymentMethodLabel(line.payment_method)))].join(" + ");
      return lines.map(line=>paymentMethodLabel(line.payment_method)+" "+money(Number(line.amount||0))).join(" + ");
    };
    const counts = {
      completed:completedRows.length,
      waiting:rows.filter(function(row){return row.status==="waiting";}).length,
      in_progress:rows.filter(function(row){return row.status==="in_progress";}).length
    };
    const daily = {};
    const cursorDates = [];
    for(let date=range.start;date<=range.end;date=reportShiftDate(date,1)){
      cursorDates.push(date);
      if(cursorDates.length>370) break;
    }
    cursorDates.forEach(function(date){daily[date]=0;});
    completedRows.forEach(function(row){
      daily[row.queue_date]=(daily[row.queue_date] || 0)+Number(row.total_amount || 0);
    });
    for(const sale of standaloneSales){
      const date=productSaleDay.format(new Date(sale.created_at));
      daily[date]=(daily[date]||0)+Number(sale.total_amount);
    }
    for(const sale of planSales){
      const date=productSaleDay.format(new Date(sale.paid_at));
      daily[date]=(daily[date]||0)+Number(sale.monthly_price||0);
    }
    const dailyItems = cursorDates.map(function(date){
      return {label:date.slice(8,10)+"/"+date.slice(5,7),value:daily[date] || 0};
    });
    const commissionsByBarber = {};
    completedRows.forEach(function(row){
      const name=barberById[row.barber_id] || row.barber_id || "Não identificado";
      commissionsByBarber[name]=(commissionsByBarber[name] || 0)+Number(row.commission_amount || 0);
    });
    for(const sale of standaloneSales){
      if(!sale.barber_id) continue;
      const name=barberById[sale.barber_id]||sale.barber_id;
      commissionsByBarber[name]=(commissionsByBarber[name]||0)+Number(sale.commission_amount);
    }
    const commissionItems = Object.keys(commissionsByBarber).map(function(name){
      return {label:name,value:commissionsByBarber[name]};
    }).sort(function(a,b){return b.value-a.value;});
    const serviceCounts = {};
    completedRows.forEach(function(row){
      (itemsByQueue[row.id] || []).forEach(function(item){
        serviceCounts[item.service_name]=(serviceCounts[item.service_name] || 0)+1;
      });
    });
    const serviceItems = Object.keys(serviceCounts).map(function(name){
      return {label:name,value:serviceCounts[name]};
    }).sort(function(a,b){return b.value-a.value;}).slice(0,8);
    const planSalesByQueue = {};
    for(const sale of planSales){
      const saleDay=productSaleDay.format(new Date(sale.paid_at));
      const match=completedRows.find(row=>row.customer_id===sale.customer_id && row.queue_date===saleDay);
      if(match) (planSalesByQueue[match.id]||(planSalesByQueue[match.id]=[])).push(sale);
    }
    const renderHistoryItem = function(name, amount, quantityLabel = ""){
      return '<li><span>'+quantityLabel+'<strong>'+safe(name)+'</strong></span>'+
        '<span class="admin-history-item-price">'+money(Number(amount ?? 0))+'</span></li>';
    };
    const renderHistoryRecord = function(row){
      const items = itemsByQueue[row.id] || [];
      const soldProducts = productItemsByQueue[row.id] || [];
      const serviceTotal = items.reduce((sum,item)=>sum+Number(item.unit_price||0),0);
      const productTotal = soldProducts.reduce((sum,item)=>sum+Number(item.line_total ?? Number(item.quantity||0)*Number(item.unit_price||0)),0);
      const attachedPlans = planSalesByQueue[row.id] || [];
      const attachedPlanTotal = attachedPlans.reduce((sum,sale)=>sum+Number(sale.monthly_price||0),0);
      const historyTotal = Number(row.total_amount||0)+attachedPlanTotal;
      const serviceLines = items.map(item=>renderHistoryItem(item.service_name,item.unit_price)).join("");
      const productDetailLines = soldProducts.map(item=>renderHistoryItem(item.product_name_snapshot || "Produto",item.line_total ?? Number(item.quantity||0)*Number(item.unit_price||0),Number(item.quantity||0)+"× ")).join("");
      const barber = barberById[row.barber_id] || row.barber_id || "Aguardando atribuição";
      const customer = customerById[row.customer_id];
      const registeredName = [customer?.first_name, customer?.last_name].filter(Boolean).join(" ").trim();
      const participantName = String(row.participant_name || "").trim();
      const name = participantName || registeredName || (row.customer_id ? "Cliente" : "Atendimento sem cadastro");
      const normalizedName = value => value.replace(/\s+/g, " ");
      const showRegistration = registeredName && normalizedName(name).localeCompare(normalizedName(registeredName), "pt-BR", {sensitivity:"base"}) !== 0;
      const payments = paymentLinesByQueue[row.id] || [];
      const showPaymentDetails = payments.length > 1 ||
        (payments.length === 1 && Number(payments[0].amount) !== Number(row.total_amount));
      return '<article class="admin-history-record">'+
        '<div class="admin-history-ticket"><span>#'+Number(queueTicketNumber(row))+'</span><strong>'+money(historyTotal)+'</strong></div>'+
        '<strong class="admin-history-customer">'+safe(name)+'</strong>'+
        (attachedPlans.length ? '<ul class="admin-history-items admin-history-plan-lines" aria-label="Planos vendidos">'+attachedPlans.map(sale=>renderHistoryItem('Plano '+sale.plan_name,sale.monthly_price)).join('')+'</ul>' : '')+
        '<div class="admin-history-payment">'+safe(paymentLabelForRow(row, false))+'</div>'+
        '<details><summary>Detalhes</summary><div class="admin-history-details">'+
        '<span><b>Barbeiro</b> '+safe(barber)+'</span>'+
        (showRegistration ? '<span><b>Cadastro</b> '+safe(registeredName)+'</span>' : '')+
        (row.status==="completed" ? '<span><b>CPF</b> '+safe(cpfByQueue[row.id]||"Não informado")+'</span>' : '')+
        '<span><b>Desconto</b> '+money(Number(row.discount_amount || 0))+'</span>'+
        (showPaymentDetails ? '<span><b>Pagamento</b> '+safe(paymentLabelForRow(row, true))+'</span>' : '')+
        '<span><b>Data</b> '+safe(formatDateTime(row.completed_at || row.created_at))+'</span>'+
        (row.cancelled_at ? '<span><b>Cancelado em</b> '+safe(formatDateTime(row.cancelled_at))+'</span>' : '')+
        (row.cancel_reason ? '<span><b>Motivo</b> '+safe(row.cancel_reason)+'</span>' : '')+
        '<div class="admin-history-composition"><b>Composição do total</b>'+
        '<span>Serviços: '+money(serviceTotal)+'</span>'+
        '<span>Produtos: '+money(productTotal)+'</span></div>'+
        (serviceLines?'<div><b>Serviços realizados</b><ul class="admin-history-items" aria-label="Serviços realizados">'+serviceLines+'</ul></div>':'')+
        (productDetailLines?'<div><b>Produtos vendidos</b><ul class="admin-history-items" aria-label="Produtos vendidos">'+productDetailLines+'</ul></div>':'')+
        (attachedPlans.length?'<div><b>Planos vendidos</b><ul class="admin-history-items" aria-label="Planos vendidos">'+attachedPlans.map(sale=>renderHistoryItem(sale.plan_name,sale.monthly_price)).join('')+'</ul></div>':'')+
        '</div><div class="admin-history-actions">'+
        (row.status==="completed" ? '<button type="button" class="admin-history-action admin-history-action-edit" data-edit-appointment="'+safe(row.id)+'" aria-label="Editar atendimento">Editar</button>' : '')+
        (row.status!=="cancelled" ? '<button type="button" class="admin-history-action" data-cancel-appointment="'+safe(row.id)+'" aria-label="Cancelar atendimento">Cancelar</button>' : '')+
        '</div></details></article>';
    };
    // The owner and José always occupy the first row; other professionals never displace them.
    const team = barberResult.data || [];
    const jose = team.find(b=>String(b.name||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().split(/\s+/).includes("jose")) || team.find(b=>b.id==="barbeiro-2");
    const primaryIds = ["barbeiro-1", jose?.id || "barbeiro-2"];
    const otherIds = [...new Set(rows.map(row=>row.barber_id||"unassigned"))].filter(id=>!primaryIds.includes(id));
    const historyGroups = view === "history" ? [...primaryIds,...otherIds].map(id=>({id,name:id==="barbeiro-1"?"Meus atendimentos":(id==="unassigned"?"Sem barbeiro identificado":(barberById[id]||(id===primaryIds[1]?"José":id))),rows:rows.filter(row=>(row.barber_id||"unassigned")===id).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)))})) : [];
    const history = historyGroups.map(group=>'<section class="admin-history-group"><div class="admin-history-heading"><div><h3>'+safe(group.name)+'</h3><p class="muted">'+group.rows.length+(group.rows.length===1?' atendimento':' atendimentos')+'</p></div><strong>'+money(group.rows.reduce((sum,row)=>sum+Number(row.total_amount||0)+(planSalesByQueue[row.id]||[]).reduce((n,sale)=>n+Number(sale.monthly_price||0),0),0))+'</strong></div>'+(group.rows.length?'<div class="admin-history-records">'+group.rows.slice(0,adminHistoryLimit).map(renderHistoryRecord).join("")+'</div>':'<p class="muted">Nenhum atendimento neste período.</p>')+'</section>').join("");

    const periodOptions = '<option value="today" '+(adminReportFilters.period==="today"?"selected":"")+'>Hoje</option>'+
      '<option value="week" '+(adminReportFilters.period==="week"?"selected":"")+'>Esta semana</option>'+
      '<option value="fortnight" '+(adminReportFilters.period==="fortnight"?"selected":"")+'>Quinzena</option>'+
      '<option value="month" '+(adminReportFilters.period==="month"?"selected":"")+'>Este mês</option>'+
      '<option value="custom" '+(adminReportFilters.period==="custom"?"selected":"")+'>Personalizado</option>';
    let html = "";
    const filterLabel = view === "history" ? "PERÍODO DO HISTÓRICO" : "PERÍODO DO RELATÓRIO";
    html += '<form id="report-filter" class="summary report-filter"><label for="report-period">' + filterLabel + '</label><select id="report-period" name="period">'+periodOptions+'</select>'+
      '<div class="report-date-fields"><label>Data inicial<input type="date" id="report-start" name="start" value="'+safe(adminReportFilters.start || range.start)+'"></label>'+
      '<label>Data final<input type="date" id="report-end" name="end" value="'+safe(adminReportFilters.end || range.end)+'"></label></div>'+
      '<button class="btn btn-primary" type="submit">APLICAR PERÍODO</button></form>';

    if(view === "history"){
      html += '<section class="summary admin-history-panel"><div class="admin-history-heading"><h3>Registros por barbeiro</h3></div>'+
        '<div class="admin-history-split">'+history+'</div>'+(historyGroups.some(group=>group.rows.length>adminHistoryLimit)?'<button type="button" class="btn btn-secondary" data-more-history>Carregar mais atendimentos</button>':'')+
        '</section>';
      const planTotal = planSales.reduce((sum,sale)=>sum+Number(sale.monthly_price||0),0);
      html += '<section class="summary admin-history-panel"><div class="admin-history-heading"><div><h3>PLANOS VENDIDOS</h3><p class="muted">'+planSales.length+' venda(s) no período</p></div><strong>'+money(planTotal)+'</strong></div>'+
        (planSales.length ? '<div class="admin-history-records">'+planSales.slice(0,adminHistoryLimit).map(sale=>{
          const customer=customerById[sale.customer_id];
          const customerName=[customer?.first_name,customer?.last_name].filter(Boolean).join(' ')||'Cliente';
          return '<article class="admin-history-record"><div class="admin-history-row"><strong>Plano</strong><div><strong>'+safe(customerName)+'</strong><small>'+safe(sale.plan_name)+' • '+safe(formatDateTime(sale.paid_at))+'</small></div><strong>Total '+money(Number(sale.monthly_price||0))+'</strong><span>'+safe(sale.payment_method||'—')+'</span></div></article>';
        }).join('')+'</div>' : '<p class="muted">Nenhuma venda de plano neste período.</p>')+'</section>';
      const standaloneTotal = standaloneSales.reduce((sum,sale)=>sum+Number(sale.total_amount),0);
      html += '<section class="summary admin-history-panel"><div class="admin-history-heading"><div><h3>PRODUTOS VENDIDOS NO PERÍODO — VENDAS AVULSAS</h3><p class="muted">'+standaloneSales.length+' venda(s) no período</p></div><strong>'+money(standaloneTotal)+'</strong></div>'+
        (standaloneSales.length ? '<div class="admin-history-records">'+standaloneSales.slice(0,adminHistoryLimit).map(sale=>
          '<article class="admin-history-record admin-standalone-sale"><div class="admin-history-row"><strong>Produto</strong><div><strong>'+safe(sale.customer_name)+'</strong><small>'+safe(formatDateTime(sale.created_at))+' • '+safe(barberById[sale.barber_id]||adminOwnerName())+'</small></div>'+
          '<strong>Total '+money(Number(sale.total_amount))+'</strong><span>'+safe(barberPaymentLabels[sale.payment_method]||sale.payment_method)+'</span>'+(sale.settlement_id?'<small>Comissão já quitada</small>':'<button type="button" class="btn btn-secondary" data-edit-product-sale="'+safe(sale.id)+'">Editar barbeiro</button>')+'</div>'+
          '<div class="admin-history-details"><div><ul class="admin-history-items" aria-label="Produtos vendidos">'+
          renderHistoryItem(sale.product_name, sale.total_amount, Number(sale.quantity)+'× ')+
          '</ul>'+(sale.product_code?'<small>Código '+safe(sale.product_code)+'</small>':'')+'</div></div></article>'
        ).join("")+'</div>' : '<p class="muted">Nenhuma venda avulsa neste período.</p>')+
        (standaloneSales.length>adminHistoryLimit?'<button type="button" class="btn btn-secondary" data-more-history>Carregar mais vendas</button>':'')+'</section>';
    } else {
      html += '<div class="report-kpis">'+
        '<article class="summary"><span class="muted">Faturamento bruto</span><strong>'+money(grossRevenue)+'</strong></article>'+
        '<article class="summary"><span class="muted">Descontos</span><strong>'+money(discountTotal)+'</strong></article>'+
        '<article class="summary"><span class="muted">Faturamento líquido</span><strong>'+money(revenue)+'</strong></article>'+
        '<article class="summary"><span class="muted">Comissões de terceiros</span><strong>'+money(commissions)+'</strong></article>'+
        '<article class="summary"><span class="muted">Após comissões de terceiros</span><strong>'+money(net)+'</strong></article>'+
        '<article class="summary"><span class="muted">Atendimentos concluídos</span><strong>'+counts.completed+'</strong></article></div>';
      const recentCompleted = [...completedRows].sort((a,b)=>String(b.completed_at||b.created_at).localeCompare(String(a.completed_at||a.created_at)));
      html += '<section class="summary admin-history-panel"><h3>ATENDIMENTOS CONCLUÍDOS</h3>'+
        (recentCompleted.length ? '<div class="admin-history-records">'+recentCompleted.slice(0,adminHistoryLimit).map(renderHistoryRecord).join("")+'</div>' :
          '<p class="muted">Nenhum atendimento neste período.</p>')+
        (recentCompleted.length>adminHistoryLimit ? '<button type="button" class="btn btn-secondary" data-more-history>Carregar mais atendimentos</button>' : '')+
        '</section>';
      html += '<section class="summary"><h3>FORMAS DE PAGAMENTO</h3>'+Object.keys(paymentTotals).map(function(method){return '<div class="summary-row"><span>'+({pix:"PIX",dinheiro:"Dinheiro",credito:"Crédito",debito:"Débito"}[method])+'</span><strong>'+money(paymentTotals[method])+'</strong></div>';}).join("")+'</section>';
      // O gráfico diário único fica no Painel Geral; relatórios preservam os demais detalhamentos.
      html += '<div class="report-chart-grid"><section class="summary report-chart"><h3>COMISSÕES POR BARBEIRO</h3>'+reportPieChart(commissionItems,money)+'</section>'+
        '<section class="summary report-chart"><h3>SERVIÇOS MAIS REALIZADOS</h3>'+reportPieChart(serviceItems,function(value){return value+" atend.";})+'</section></div>';
      html += '<section class="summary report-chart"><h3>PRODUTOS MAIS VENDIDOS</h3>'+(productSales.items.length?reportPieChart(productSales.items.slice(0,8).map(function(item){return {label:item.label,value:item.quantity};}),function(value){return value+" un."; }):'<p class="muted">Nenhum produto vendido neste período</p>')+'</section>';
      const statusItems=[
        {label:"Aguardando",value:counts.waiting},
        {label:"Em atendimento",value:counts.in_progress},
        {label:"Concluídos",value:counts.completed}
      ];
      html += '<section class="summary report-chart"><h3>STATUS DOS ATENDIMENTOS</h3>'+reportPieChart(statusItems,function(value){return String(value)+" atend.";})+'</section>';
    }

    if(!isCurrent()) return;
    target.innerHTML = html;
    target.querySelectorAll("[data-more-history]").forEach(button=>button.onclick=()=>{adminHistoryLimit+=20;renderAdminReports(view,embedded);});
    target.querySelectorAll("[data-cancel-appointment]").forEach(button=>button.addEventListener("click",()=>openCancelAppointmentDialog(button.dataset.cancelAppointment,()=>renderAdminReports(view,embedded))));
    target.querySelectorAll("[data-edit-appointment]").forEach(button => button.onclick = () => {
      const id = button.dataset.editAppointment;
      const row = completedRows.find(entry => entry.id === id);
      if(row) openCompletedAppointmentEditor(row, itemsByQueue[id] || [], productItemsByQueue[id] || [],
        paymentLinesByQueue[id] || [], () => renderAdminReports(view,embedded));
    });
     target.querySelectorAll("[data-edit-product-sale]").forEach(button=>button.onclick=()=>{
       const sale=standaloneSales.find(entry=>entry.id===button.dataset.editProductSale);
       if(sale) openStandaloneProductSaleEditor(sale,barberResult.data||[],()=>renderAdminReports(view,embedded));
     });
    const filter = target.querySelector("#report-filter");
    filter.querySelector("#report-period").addEventListener("change",function(){
      const custom=this.value==="custom";
      filter.querySelector("#report-start").disabled=!custom;
      filter.querySelector("#report-end").disabled=!custom;
    });
    const customFields=adminReportFilters.period==="custom";
    filter.querySelector("#report-start").disabled=!customFields;
    filter.querySelector("#report-end").disabled=!customFields;
    filter.addEventListener("submit",function(event){
      event.preventDefault();
      const fd=new FormData(filter);
      adminHistoryLimit=20;
      adminReportFilters.period=String(fd.get("period") || "month");
      adminReportFilters.start=String(fd.get("start") || "");
      adminReportFilters.end=String(fd.get("end") || "");
      if(target.isConnected) renderAdminReports(view, embedded);
    });
  } catch(error) {
    if(!isCurrent()) return;
    target.innerHTML = '<section class="summary"><p class="muted">'+safe(error.message)+'</p></section>';
  }
}


// ===== GERENCIAMENTO ADMINISTRATIVO LACORTE =====
let adminView = "queue";






async function renderAdminCustomers(target){
  if(state.role !== "admin") return;
  const embedded = target;
  target = openAdminSection(target, "customers", "Clientes cadastrados",
    "Cadastro permanente e histórico de visitas da clientela.",
    "Dados pessoais e histórico completos • Acesso exclusivo do administrador.");
  const isCurrent = showAdminLoading(target, "Carregando clientes e histórico...");
  try {
    const results = await Promise.all([
      db.from("customers").select("id,first_name,last_name,email,phone,birth_date,created_at").is("deleted_at",null).order("created_at",{ascending:false}).limit(500),
      db.from("lacorte_queue").select("id,customer_id,queue_date,queue_number,group_ticket_number,group_id,participant_index,participant_name,status,total_amount,barber_id,payment_method,created_at,completed_at").order("created_at",{ascending:false}).limit(2000),
      db.from("barbers").select("id,name")
    ]);
    if(results[0].error) throw new Error("Não foi possível carregar os clientes: "+results[0].error.message);
    if(results[1].error) throw new Error("Não foi possível carregar o histórico: "+results[1].error.message);
    if(results[2].error) throw new Error("Não foi possível carregar os barbeiros: "+results[2].error.message);
    const customers = results[0].data || [];
    const cpfResult=customers.length ? await db.from("lacorte_customer_cpfs").select("customer_id,cpf").in("customer_id",customers.map(c=>c.id)) : {data:[],error:null};
    if(cpfResult.error)throw new Error("Não foi possível consultar os CPFs dos clientes.");
    const cpfByCustomer=Object.fromEntries((cpfResult.data||[]).map(x=>[x.customer_id,x.cpf]));
    const queueRows = results[1].data || [];
    const barberNames = {};
    (results[2].data || []).forEach(function(b){barberNames[b.id]=b.name;});
    const history = {};
    queueRows.forEach(function(row){
      if(!history[row.customer_id]) history[row.customer_id]=[];
      history[row.customer_id].push(row);
    });
    const attendedCustomers = customers.filter(function(customer){return (history[customer.id] || []).some(function(row){return row.status==="completed";});}).sort(function(a,b){ const nameA=((a.first_name||"")+" "+(a.last_name||"")).trim(); const nameB=((b.first_name||"")+" "+(b.last_name||"")).trim(); return nameA.localeCompare(nameB,"pt-BR",{sensitivity:"base"}); });
    let html = "";
    html += '<section class="summary"><h3>BASE DE CLIENTES</h3><p class="muted">'+attendedCustomers.length+' cadastro(s) carregado(s). Pesquise por nome, telefone, CPF ou e-mail.</p><label for="customer-admin-search">BUSCAR CLIENTE</label><input id="customer-admin-search" type="search" placeholder="Digite nome, telefone, CPF ou e-mail"></section>';
    if(!attendedCustomers.length) html += '<section class="summary"><p class="muted">Nenhum cliente com atendimento finalizado.</p></section>';
    attendedCustomers.forEach(function(customer){
      const fullName=(customer.first_name||"")+" "+(customer.last_name||"");
      const rows=history[customer.id]||[];
      const completed=rows.filter(function(row){return row.status==="completed";});
      const spent=completed.reduce(function(sum,row){return sum+Number(row.total_amount||0);},0);
      const visitCount=new Set(rows.map(row=>row.group_id||row.id)).size;
      const lastVisit=rows.length?rows[0].created_at:null;
      const searchText=(fullName+" "+(customer.phone||"")+" "+(customer.email||"")+" "+(cpfByCustomer[customer.id]||"")).toLocaleLowerCase("pt-BR");
      html += '<details class="summary admin-customer-card" data-customer-card data-search="'+safe(searchText)+'"><summary><strong>'+safe(fullName.trim()||"Cliente sem nome")+'</strong><span class="admin-customer-chevron" aria-hidden="true">⌄</span></summary>';
      html += '<div class="admin-customer-details"><div class="admin-customer-stats"><div><span>VISITAS</span><strong>'+visitCount+'</strong></div><div><span>VALOR CONCLUÍDO</span><strong>'+money(spent)+'</strong></div></div><div class="summary-row"><span>Telefone</span><strong>'+safe(customer.phone||"—")+'</strong></div><div class="summary-row"><span>CPF</span><strong>'+safe(cpfByCustomer[customer.id]||"Não informado")+'</strong></div><div class="summary-row"><span>E-mail</span><strong>'+safe(customer.email||"—")+'</strong></div><div class="summary-row"><span>Aniversário</span><strong>'+safe(customer.birth_date||"—")+'</strong></div><div class="summary-row"><span>Cadastro</span><strong>'+formatDateTime(customer.created_at)+'</strong></div><div class="summary-row"><span>Última entrada</span><strong>'+formatDateTime(lastVisit)+'</strong></div><form class="admin-form customer-edit-form" data-customer-form="' + safe(customer.id) + '"><h4>EDITAR CADASTRO</h4><label>Nome</label><input name="first_name" required maxlength="80" value="' + safe(customer.first_name||"") + '"><label>Sobrenome</label><input name="last_name" required maxlength="100" value="' + safe(customer.last_name||"") + '"><label>Telefone</label><input name="phone" type="tel" required maxlength="20" value="' + safe(customer.phone||"") + '"><label>E-mail</label><input name="email" type="email" value="' + safe(customer.email||"") + '"><label>Aniversário</label><input name="birth_date" type="date" value="' + safe(customer.birth_date||"") + '"><button class="btn btn-secondary" type="submit">SALVAR CADASTRO</button><p class="muted" data-customer-save-status role="status"></p></form><button type="button" class="btn btn-secondary" data-delete-customer="' + safe(customer.id) + '">EXCLUIR CLIENTE</button><h4>HISTÓRICO DE ATENDIMENTOS</h4>';
      if(!rows.length) html += '<p class="muted">Nenhuma entrada na fila registrada.</p>';
      else {
        html += '<div class="report-table-wrap"><table class="report-table"><thead><tr><th>Data</th><th>Senha</th><th>Status</th><th>Barbeiro</th><th>Valor</th></tr></thead><tbody>';
        rows.slice(0,30).forEach(function(row){
          html += '<tr><td>'+safe(row.queue_date||"—")+'</td><td>#'+safe(queueTicketNumber(row))+(row.participant_name ? ' · '+safe(row.participant_name) : '')+'</td><td>'+safe(statusLabel(row.status))+'</td><td>'+safe(barberNames[row.barber_id]||"—")+'</td><td>'+money(Number(row.total_amount||0))+'</td></tr>';
        });
        html += '</tbody></table></div>';
        if(rows.length>30) html += '<p class="muted">Mostrando as 30 visitas mais recentes de '+rows.length+'.</p>';
      }
      html += '</div></details>';
    });
    if(!isCurrent()) return;
    target.innerHTML=html;
    target.querySelectorAll("[data-delete-customer]").forEach(button=>button.addEventListener("click",()=>openDeleteCustomerDialog(button.dataset.deleteCustomer,()=>renderAdminCustomers(embedded))));
    const search=target.querySelector("#customer-admin-search");
    if(search) search.addEventListener("input",function(){
      const term=search.value.trim().toLocaleLowerCase("pt-BR");
      target.querySelectorAll("[data-customer-card]").forEach(function(card){
        card.hidden=!card.dataset.search.includes(term);
      });
    });
    target.querySelectorAll("[data-customer-form]").forEach(function(form){
      form.addEventListener("submit",async function(event){
        event.preventDefault();
        const fd=new FormData(form);
        const phone=String(fd.get("phone")||"").replace(/\D/g,"");
        const status=form.querySelector("[data-customer-save-status]");
        const button=form.querySelector('button[type="submit"]');
        if(phone.length<10){status.textContent="Informe um telefone válido com DDD.";return;}
        button.disabled=true;
        status.textContent="Salvando cadastro...";
        const result=await db.from("customers").update({
          first_name:String(fd.get("first_name")||"").trim(),
          last_name:String(fd.get("last_name")||"").trim(),
          phone:phone,
          email:String(fd.get("email")||"").trim().toLowerCase()||null,
          birth_date:String(fd.get("birth_date")||"")||null,
          updated_at:new Date().toISOString()
        }).eq("id",form.dataset.customerForm);
        if(result.error){
          button.disabled=false;
          status.textContent="Não foi possível salvar: "+result.error.message;
          return;
        }
        status.textContent="Cadastro atualizado.";
        if(target.isConnected) renderAdminCustomers(embedded);
      });
    });
  } catch(error) {
    if(!isCurrent()) return;
    target.innerHTML='<section class="summary"><p class="muted">'+safe(error.message)+'</p></section>';
  }
}

async function runAdminTeamAction(body){
  const result = await db.functions.invoke("lacorte-admin-team", {body});
  if(result.error){
    let detail;
    try { detail = await result.error.context?.json(); } catch {}
    throw new Error(detail?.error || result.data?.error || result.error.message || "Não foi possível concluir a operação.");
  }
  if(result.data?.ok !== true || result.data?.error) throw new Error(result.data?.error || "O servidor não confirmou a operação. Atualize a lista.");
  if(body.action === "delete" && result.data.deleted_id !== body.id) throw new Error("O servidor não confirmou a exclusão deste barbeiro.");
  return result.data;
}

async function renderAdminManagement(view=adminView, target){
  if(state.role !== "admin") return;
  const servicesOnly = view === "services";
  const selectedTab = target?.querySelector("[data-manage-tab].active")?.dataset.manageTab;
  const embedded = target;
  target = openAdminSection(target, view, servicesOnly ? "Serviços e preços" : "Gestão da barbearia",
    servicesOnly ? "Consulte o catálogo ativo e os valores praticados." : "Equipe e comissões da operação.",
    "Área exclusiva do administrador. As alterações são salvas diretamente no Supabase.");
  const isCurrent = showAdminLoading(target, "Carregando cadastros...");
  try {
    const results = await Promise.all([
      servicesOnly
        ? Promise.resolve({data:[],error:null})
        : db.from("barbers").select("id,name,first_name,last_name,age,email,active,commission_percent").order("name"),
      servicesOnly
        ? db.from("services").select("id,name,detail,price,active").eq("active",true).order("name")
        : Promise.resolve({data:[],error:null})
    ]);
    if(results[0].error) throw new Error("Erro ao carregar barbeiros: " + results[0].error.message);
    if(results[1].error) throw new Error("Erro ao carregar serviços: " + results[1].error.message);
    const barberRows = results[0].data || [];
    const serviceRows = results[1].data || [];
    let html = "";
    const workspaceClass = servicesOnly ? "admin-workspace is-services" : "admin-workspace is-management";
    const workspaceTitle = servicesOnly ? "Catálogo de serviços" : "Gestão da barbearia";
    const workspaceDescription = servicesOnly
      ? "Serviços disponíveis e seus preços atuais."
      : "Acessos profissionais, equipe e comissões.";
    const tabsMarkup = servicesOnly
      ? '<button type="button" class="manage-tab active" role="tab" aria-selected="true" data-manage-tab="services">Catálogo</button>'
      : '<button type="button" class="manage-tab active" role="tab" aria-selected="true" data-manage-tab="barbers">Equipe</button>';
    html += '<div class="' + workspaceClass + '"><div class="admin-section-heading"><span class="eyebrow">CONFIGURAÇÕES</span><h2>' +
      workspaceTitle + '</h2><p class="muted">' + workspaceDescription +
      '</p></div><nav class="manage-tabs" role="tablist" aria-label="Configurações da barbearia">' +
      tabsMarkup + '</nav>';
    if(!servicesOnly){

      html += '<div class="manage-panel active" role="tabpanel" data-manage-panel="barbers"><section class="summary manage-overview-card"><div class="manage-panel-heading"><div><h3>EQUIPE</h3><p class="muted">Profissionais cadastrados.</p></div><span class="manage-count">' + barberRows.length + '</span></div><button type="button" class="btn btn-primary admin-reveal-button" data-reveal="new-barber-form">+ ADICIONAR BARBEIRO</button><div id="new-barber-form-wrap" class="admin-reveal-content" hidden><form id="new-barber-form" class="admin-form lacorte-team-compact"><label>Nome<input name="first_name" required maxlength="80"></label><label>Sobrenome<input name="last_name" required maxlength="80"></label><label>Idade<input name="age" type="number" min="16" max="110" required></label><label>E-mail<input name="email" type="email" required></label><button class="btn btn-primary" type="submit">CADASTRAR E ENVIAR CONVITE</button></form></div><button type="button" class="btn btn-secondary admin-list-toggle" data-list-toggle="barber-list">VER BARBEIROS CADASTRADOS</button><div id="barber-list" class="admin-reveal-content" hidden><div class="manage-overview-list lacorte-team-list">';
      barberRows.forEach(function(b){
        if(b.id === "barbeiro-1"){
          html += '<article class="lacorte-team-card"><div class="lacorte-team-card-head"><strong>' + safe(b.name) + '</strong><span>Administrador</span></div><p class="muted">Conta do proprietário protegida.</p></article>';
          return;
        }
        html += '<article class="lacorte-team-card"><div class="lacorte-team-card-head"><strong>' + safe(b.name) + '</strong><span>' + (b.active ? 'Ativo' : 'Inativo') + '</span></div><div class="lacorte-team-actions"><button class="btn btn-secondary" type="button" data-edit-barber="' + safe(b.id) + '" aria-expanded="false">EDITAR</button><button class="btn btn-secondary" type="button" data-delete-barber="' + safe(b.id) + '">EXCLUIR BARBEIRO</button><button class="btn btn-secondary" type="button" data-resend-barber="' + safe(b.id) + '">REENVIAR CONVITE</button></div><form class="admin-form lacorte-team-compact" data-barber-form="' + safe(b.id) + '" hidden><label>Nome<input name="first_name" required value="' + safe(b.first_name || b.name.split(" ")[0]) + '"></label><label>Sobrenome<input name="last_name" required value="' + safe(b.last_name || b.name.split(" ").slice(1).join(" ")) + '"></label><label>Idade<input name="age" type="number" min="16" max="110" required value="' + safe(b.age || "") + '"></label><label>E-mail<input type="email" readonly value="' + safe(b.email || "") + '"></label><label>Comissão sobre serviços (%)<input name="commission_percent" type="number" min="0" max="100" step="0.01" required value="' + Number(b.commission_percent ?? 50) + '"></label><small class="muted">Aplicada aos próximos serviços concluídos deste profissional.</small><label class="admin-check"><input name="active" type="checkbox" ' + (b.active ? 'checked' : '') + '> Profissional ativo</label><button class="btn btn-primary" type="submit">SALVAR ALTERAÇÕES</button></form></article>';
      });
      if(!barberRows.length) html += '<p class="muted">Nenhum profissional cadastrado.</p>';
      html += '</div></div></section></div>';
    }
    html += '<div class="manage-panel ' + (servicesOnly ? "active" : "") + '" role="tabpanel" data-manage-panel="services"><section class="summary manage-overview-card"><div class="manage-panel-heading"><div><h3>SERVIÇOS E PREÇOS</h3><p class="muted">Catálogo disponível na LaCorte.</p></div><span class="manage-count">' + serviceRows.length + '</span></div><button type="button" class="btn btn-primary admin-reveal-button" data-reveal="new-service-form">+ ADICIONAR CORTE / SERVIÇO</button><div id="new-service-form-wrap" class="admin-reveal-content" hidden><form id="new-service-form" class="admin-form"><label>Nome do serviço</label><input name="name" required maxlength="80" placeholder="Ex.: Corte"><label>Descrição</label><input name="detail" maxlength="160" placeholder="Descrição curta"><label>Preço (R$)</label><input name="price" type="number" min="0" step="0.01" required placeholder="45,00"><button class="btn btn-primary" type="submit">CADASTRAR SERVIÇO</button></form></div><button type="button" class="btn btn-secondary admin-list-toggle" data-list-toggle="service-list">VER SERVIÇOS CADASTRADOS</button><div id="service-list" class="admin-reveal-content" hidden><div class="manage-overview-list">';
    serviceRows.forEach(function(s){
      html += '<article class="summary admin-item lc-service-item"><div class="manage-panel-heading"><div><strong>' + safe(s.name) + '</strong><p class="muted">' + money(Number(s.price || 0)) + (s.active ? '' : ' · Inativo') + '</p></div><div class="lc-service-actions"><button class="btn btn-secondary" type="button" data-edit-service="' + safe(s.id) + '">EDITAR</button>' + (s.active ? '<button class="btn btn-secondary" type="button" data-retire-service="' + safe(s.id) + '">EXCLUIR</button>' : '') + '</div></div><form class="admin-form" data-service-form="' + safe(s.id) + '" hidden><label>Nome</label><input name="name" required maxlength="80" value="' + safe(s.name) + '"><label>Descrição</label><input name="detail" maxlength="160" value="' + safe(s.detail || '') + '"><label>Preço (R$)</label><input name="price" type="number" min="0" step="0.01" value="' + Number(s.price || 0) + '" required><label class="admin-check"><input name="active" type="checkbox" ' + (s.active ? 'checked' : '') + '> Serviço ativo</label><button class="btn btn-secondary" type="submit">SALVAR ALTERAÇÕES</button></form></article>';
    });
    if(!serviceRows.length) html += '<p class="muted">Nenhum serviço cadastrado.</p>';
    html += '</div></div></section></div></div>';
    if(!isCurrent()) return;
    target.innerHTML = html;
    target.querySelectorAll('[data-reveal]').forEach(function(button){
      button.addEventListener('click',function(){
        const wrap = target.querySelector('#'+button.dataset.reveal+'-wrap');
        if(!wrap) return;
        const opening = wrap.hidden;
        wrap.hidden = !opening;
        button.textContent = opening ? 'FECHAR CADASTRO' : (button.dataset.reveal === 'new-service-form' ? '+ ADICIONAR CORTE / SERVIÇO' : '+ ADICIONAR BARBEIRO');
        if(opening) wrap.querySelector('input')?.focus();
      });
    });
    target.querySelectorAll('[data-list-toggle]').forEach(function(button){
      button.addEventListener('click',function(){
        const list = target.querySelector('#'+button.dataset.listToggle);
        if(!list) return;
        list.hidden = !list.hidden;
        button.textContent = list.hidden ? (button.dataset.listToggle === 'service-list' ? 'VER SERVIÇOS CADASTRADOS' : 'VER BARBEIROS CADASTRADOS') : 'OCULTAR LISTA';
      });
    });
    target.querySelectorAll("[data-manage-tab]").forEach(function(tab){
      tab.addEventListener("click", function(){
        const selected = tab.dataset.manageTab;
        target.querySelectorAll("[data-manage-tab]").forEach(function(item){
          const active = item === tab;
          item.classList.toggle("active",active);
          item.setAttribute("aria-selected",active ? "true" : "false");
        });
        target.querySelectorAll("[data-manage-panel]").forEach(function(panel){
          panel.classList.toggle("active",panel.dataset.managePanel === selected);
        });
      });
    });

    if(selectedTab){
      target.querySelector('[data-manage-tab="'+selectedTab+'"]')?.click();
    }

    target.querySelectorAll("[data-edit-barber]").forEach(button=>{
      button.addEventListener("click",()=>{
        const form=button.closest(".lacorte-team-card")?.querySelector("[data-barber-form]");
        if(!form)return;
        form.hidden=!form.hidden;
        button.setAttribute("aria-expanded",String(!form.hidden));
        button.textContent=form.hidden?"EDITAR":"FECHAR EDIÇÃO";
      });
    });
    target.querySelectorAll("[data-delete-barber]").forEach(button=>{
      button.addEventListener("click",async()=>{
        const id=button.dataset.deleteBarber;
        if(!confirm("Excluir o cadastro e a conta de acesso deste barbeiro? Se houver histórico de atendimentos, use a opção de desativar."))return;
        button.disabled=true;
        try {
          const data=await runAdminTeamAction({action:"delete",id});
          if(target.isConnected)await renderAdminManagement(view,embedded);
          alert(data.message);
        } catch(error) { alert(error.message); }
        finally { button.disabled=false; }
      });
    });
    target.querySelectorAll("[data-resend-barber]").forEach(button=>{
      button.addEventListener("click",async()=>{
        button.disabled=true;
        try {
          const data=await runAdminTeamAction({action:"resend_invite",id:button.dataset.resendBarber});
          alert(data.message);
        } catch(error) { alert(error.message); }
        finally { button.disabled=false; }
      });
    });
    const newBarber = target.querySelector("#new-barber-form");
    if(newBarber) newBarber.addEventListener("submit", async function(e){
      e.preventDefault();
      const fd = new FormData(newBarber);
      const button=newBarber.querySelector('button[type="submit"]');
      button.disabled=true;
      try {
        const data=await runAdminTeamAction({action:"create",first_name:String(fd.get("first_name")||"").trim(),last_name:String(fd.get("last_name")||"").trim(),age:Number(fd.get("age")),email:String(fd.get("email")||"").trim(),commission:50});
        if(target.isConnected)await renderAdminManagement(view,embedded);
        alert(data.message);
      } catch(error) { alert(error.message); }
      finally { button.disabled=false; }
    });

    target.querySelectorAll("[data-barber-form]").forEach(function(form){
      form.addEventListener("submit", async function(e){
        e.preventDefault();
        const fd = new FormData(form);
        const button=form.querySelector('button[type="submit"]');
        button.disabled=true;
        try {
          const commissionPercent=Number(fd.get("commission_percent"));
          if(!Number.isFinite(commissionPercent)||commissionPercent<0||commissionPercent>100)throw new Error("A comissão de serviços deve ficar entre 0 e 100.");
          const data=await runAdminTeamAction({action:"update",id:form.dataset.barberForm,first_name:String(fd.get("first_name")||"").trim(),last_name:String(fd.get("last_name")||"").trim(),age:Number(fd.get("age")),active:fd.get("active")==="on"});
          const commissionResult=await db.rpc("lacorte_admin_update_barber_service_commission",{p_barber_id:form.dataset.barberForm,p_commission_percent:commissionPercent});
          if(commissionResult.error)throw commissionResult.error;
          if(target.isConnected)await renderAdminManagement(view,embedded);
          alert(data.message);
        } catch(error) { alert(error.message); }
        finally { button.disabled=false; }
      });
    });

    const newService = target.querySelector("#new-service-form");
    if(newService) newService.addEventListener("submit", async function(e){
      e.preventDefault();
      const fd = new FormData(newService);
      const name = String(fd.get("name") || "").trim();
      const price = Number(fd.get("price"));
      if(!name || !Number.isFinite(price) || price < 0) return alert("Confira o nome e o preço.");
      const id = slugId(name);
      const result = await db.from("services").insert({
        id:id,name:name,detail:String(fd.get("detail") || "").trim(),price:price,active:true
      });
      if(result.error) return alert("Não foi possível cadastrar. O identificador pode já existir. " + result.error.message);
      alert("Serviço cadastrado.");
      if(target.isConnected) renderAdminManagement(view, embedded);
    });

    target.querySelectorAll("[data-edit-service]").forEach(function(button){
      button.addEventListener("click",function(){
        const card=button.closest(".lc-service-item");
        const form=card && card.querySelector("[data-service-form]");
        if(!form) return;
        form.hidden=!form.hidden;
        button.textContent=form.hidden?"EDITAR":"FECHAR";
      });
    });
    target.querySelectorAll("[data-retire-service]").forEach(function(button){
      button.addEventListener("click",async function(){
        if(!confirm("Retirar este serviço do catálogo? O histórico de atendimentos será preservado.")) return;
        button.disabled=true;
        const result=await db.from("services").update({active:false}).eq("id",button.dataset.retireService);
        if(result.error){button.disabled=false;return alert("Erro ao retirar serviço: "+result.error.message);}
        alert("Serviço retirado do catálogo.");
        if(target.isConnected) renderAdminManagement(view,embedded);
      });
    });
    target.querySelectorAll("[data-service-form]").forEach(function(form){
      form.addEventListener("submit", async function(e){
        e.preventDefault();
        const fd = new FormData(form);
        const price = Number(fd.get("price"));
        if(!Number.isFinite(price) || price < 0) return alert("Informe um preço válido.");
        const result = await db.from("services").update({
          name:String(fd.get("name") || "").trim(),
          detail:String(fd.get("detail") || "").trim(),
          price:price,
          active:fd.get("active") === "on"
        }).eq("id",form.dataset.serviceForm);
        if(result.error) return alert("Erro ao salvar serviço: " + result.error.message);
        alert("Serviço atualizado.");
        if(target.isConnected) renderAdminManagement(view, embedded);
      });
    });
  } catch(error) {
    if(!isCurrent()) return;
    target.innerHTML = '<p class="muted">' + safe(error.message) + '</p>';
  }
}

function productPhotoField(product){
  const savedPhoto = /^https:\/\//i.test(product?.image_url || '') ? product.image_url : '';
  return '<div class="admin-product-photo"><img class="admin-product-photo-preview" data-product-photo-preview alt="Prévia da foto do produto" referrerpolicy="no-referrer" width="144" height="144"'+
    (savedPhoto?' src="'+safe(savedPhoto)+'"':' hidden')+'><button class="btn btn-outline" type="button" data-choose-photo>Escolher foto</button>'+
    '<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" hidden>'+
    '<small class="muted" role="status" data-photo-name>Foto do produto (opcional)</small></div>';
}

async function uploadAdminProductPhoto(preview, path){
  const bytes = Uint8Array.from(atob(preview.split(",")[1]), character => character.charCodeAt(0));
  const bucket = db.storage.from("lacorte-product-photos");
  const result = await bucket.upload(path, new Blob([bytes], {type:"image/webp"}), {
    cacheControl:"31536000", contentType:"image/webp", upsert:false
  });
  // A retry can find the same upload when the first response never arrived.
  const code = String(result.error?.statusCode || result.error?.status || "");
  if(result.error && code !== "409" && result.error.error !== "Duplicate") throw result.error;
  return bucket.getPublicUrl(path).data.publicUrl;
}

function inventoryStockFields(product){
  return '<div class="inventory-fields">'+
    '<label>'+ (product?'Estoque atual':'Quantidade inicial') +
    '<input name="stock" type="number" min="0" max="'+(product?'2147483647':'100000')+'" step="1" required value="'+Number(product?.stock_quantity ?? 0)+'"></label>'+
    '<label>Estoque baixo<input name="low_stock_threshold" type="number" min="0" max="100000" step="1" required value="'+Number(product?.low_stock_threshold ?? 3)+'"></label>'+
    '</div><small class="muted">O aviso aparece quando o estoque chega a esse limite.</small>';
}

function inventoryProductFields(product){
  return '<div class="inventory-fields"><label>Nome do produto<input name="name" maxlength="100" required placeholder="Ex.: Pomada modeladora" value="'+safe(product?.name || '')+'"></label>'+
    '<label>Preço de venda (R$)<input name="price" type="number" min="0" step="0.01" max="99999999.99" required placeholder="0,00" value="'+(product?Number(product.price).toFixed(2):'')+'"></label>'+
    '<label>Comissão padrão do produto (%)<input name="commission_percent" type="number" min="0" max="100" step="0.01" required value="'+Number(product?.commission_percent ?? 0)+'"></label></div>'+
    productPhotoField(product)+
    (!product?'<fieldset><legend>Estoque inicial</legend>'+inventoryStockFields()+'</fieldset>':'')+
    '<details class="inventory-optional"><summary>Mais informações</summary><div class="inventory-fields">'+
    '<label>Código do produto<input name="sku" maxlength="40" placeholder="Opcional" value="'+safe(product?.sku || '')+'"></label></div>'+
    '<label>Descrição<textarea name="description" maxlength="240" rows="2" placeholder="Opcional">'+safe(product?.description || '')+'</textarea></label></details>'+
    (product?'<label class="inventory-active"><input name="active" type="checkbox" '+(product.active?'checked':'')+'> Disponível para venda</label>':'');
}

async function renderAdminProducts(target){
  if(state.role !== "admin") return;
  const embedded = target;
  const previous = target?.querySelector('[data-inventory-search]')?.value || '';
  const previousFilter = target?.querySelector('[data-inventory-filter]')?.value || 'all';
  const historyOpen = target?.querySelector('[data-inventory-history]')?.open || false;
  target = openAdminSection(target, "products", "Produtos e estoque", "");
  const isCurrent = showAdminLoading(target, "Carregando estoque...");
  try {
    const [productsResult, movementsResult] = await Promise.all([
      db.from("lacorte_products").select("id,name,description,sku,image_url,price,commission_percent,stock_quantity,low_stock_threshold,active").order("name"),
      db.from("lacorte_product_stock_movements").select("id,product_id,quantity_delta,reason,created_at").order("created_at", {ascending:false}).limit(50)
    ]);
    if(productsResult.error) throw new Error("Não foi possível carregar os produtos. " + productsResult.error.message);
    const products = productsResult.data || [];
    const movements = movementsResult.data || [];
    const productById = new Map(products.map(product=>[String(product.id), product]));
    const low = product=>product.active && Number(product.stock_quantity)<=Number(product.low_stock_threshold);
    const active = products.filter(product=>product.active);
    const summary = [
      [products.length,"Produtos cadastrados"],[active.length,"Disponíveis para venda"],
      [products.filter(low).length,"Com estoque baixo"],
      [money(products.reduce((sum,p)=>sum+Number(p.price)*Number(p.stock_quantity),0)),"Valor de venda em estoque"]
    ];
    if(!isCurrent()) return;
    target.innerHTML='<section class="inventory-workspace" aria-label="Produtos e estoque">'+
      '<header class="inventory-toolbar"><h3>Catálogo</h3><button type="button" class="btn btn-primary" data-inventory-new>+ Novo produto</button></header>'+
      '<div class="inventory-metrics">'+summary.map(([value,label])=>'<div><strong>'+safe(value)+'</strong><span>'+label+'</span></div>').join('')+'</div>'+
      '<p class="inventory-status" role="status" data-inventory-status></p>'+
      '<div class="inventory-filters"><label>Buscar produto<input type="search" data-inventory-search placeholder="Nome ou código"></label>'+
      '<label>Mostrar<select data-inventory-filter><option value="all">Todos os produtos</option><option value="active">Disponíveis para venda</option>'+
      '<option value="low">Estoque baixo</option><option value="inactive">Inativos</option></select></label></div>'+
      '<div class="inventory-grid" data-inventory-grid></div>'+
      '<details class="inventory-history" data-inventory-history'+(historyOpen?' open':'')+'><summary>Histórico de movimentações</summary>'+
      (movementsResult.error?'<p role="alert">Não foi possível carregar o histórico.</p>':movements.length?
       '<ul>'+movements.map(movement=>{
         const delta=Number(movement.quantity_delta);
         const stamp=new Date(movement.created_at).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"});
         return '<li><strong class="'+(delta>0?'inventory-in':'inventory-out')+'">'+(delta>0?'+':'')+delta+
           ' un.</strong><span><strong>'+safe(productById.get(String(movement.product_id))?.name || 'Produto')+'</strong><small>'+
           safe(movement.reason)+'</small></span><time datetime="'+safe(movement.created_at)+'">'+safe(stamp)+'</time></li>';
       }).join('')+'</ul>':'<p class="muted">Nenhuma movimentação registrada.</p>')+'</details>'+
      '<dialog class="inventory-dialog" aria-labelledby="inventory-dialog-title"></dialog></section>';
    const search=target.querySelector('[data-inventory-search]');
    const filter=target.querySelector('[data-inventory-filter]');
    const grid=target.querySelector('[data-inventory-grid]');
    const dialog=target.querySelector('dialog');
    search.value=previous;
    filter.value=previousFilter;
    const normalize=value=>String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
    function drawCards(){
      const query=normalize(search.value);
      const visible=products.filter(product=>{
        const status=filter.value;
        return (status==='all'||status==='active'&&product.active||status==='low'&&low(product)||status==='inactive'&&!product.active)
          && (!query||normalize(product.name).includes(query)||normalize(product.sku).includes(query));
      });
      grid.innerHTML=visible.map(product=>{
        const photo=/^https:\/\//i.test(product.image_url||'')?'<img loading="lazy" alt="" src="'+safe(product.image_url)+'">':'<span aria-hidden="true">Foto</span>';
        const status=!product.active?'Inativo':Number(product.stock_quantity)===0?'Sem estoque':low(product)?'Estoque baixo':'Disponível';
        const tone=!product.active?'inactive':low(product)?'low':'ok';
        return '<article class="inventory-card"><div class="inventory-card-top"><div class="inventory-photo">'+photo+'</div>'+
          '<div><h4>'+safe(product.name)+'</h4>'+(product.sku?'<small>Cód. '+safe(product.sku)+'</small>':'')+
          '<strong class="inventory-price">'+money(Number(product.price))+'</strong><small>Comissão: '+Number(product.commission_percent||0)+'%</small></div></div>'+
          '<div class="inventory-card-stock"><span><strong>'+Number(product.stock_quantity)+'</strong> un. em estoque</span>'+
          '<span class="inventory-badge inventory-badge-'+tone+'">'+status+'</span></div>'+
          '<div class="inventory-card-actions"><button type="button" class="btn btn-outline" data-inventory-edit="'+safe(product.id)+'" aria-label="Editar '+safe(product.name)+'">Editar produto</button>'+
          '<button type="button" class="btn btn-secondary" data-inventory-stock="'+safe(product.id)+'" aria-label="Ajustar estoque de '+safe(product.name)+'">Ajustar estoque</button></div></article>';
      }).join('')||'<p class="inventory-empty">'+(products.length?'Nenhum produto encontrado.':'Nenhum produto cadastrado. Toque em Novo produto para começar.')+'</p>';
    }
    search.oninput=drawCards;
    filter.onchange=drawCards;
    drawCards();

    async function saved(message, productId, action){
      dialog.close();
      if(!target.isConnected) return;
      await renderAdminProducts(embedded);
      if(!target.isConnected) return;
      const status=target.querySelector('[data-inventory-status]');
      if(status) status.textContent=message;
      const previousButton=[...target.querySelectorAll('[data-inventory-'+action+']')].find(button=>button.dataset[action==='stock'?'inventoryStock':'inventoryEdit']===productId);
      (previousButton || target.querySelector('[data-inventory-new]'))?.focus({preventScroll:true});
    }

    function openEditor(mode, product){
      const isStock=mode==='stock',editing=Boolean(product);
      const title=isStock?'Ajustar estoque':editing?'Editar produto':'Novo produto';
      dialog.innerHTML='<header class="inventory-dialog-heading"><div><h3 id="inventory-dialog-title">'+title+'</h3>'+
        (editing?'<p>'+safe(product.name)+'</p>':'')+'</div><button type="button" class="inventory-close" data-inventory-close aria-label="Fechar">×</button></header>'+
        '<form '+(isStock?'data-stock-form':editing?'data-product-form':'id="lc-new-product-form"')+'>'+
        (isStock?inventoryStockFields(product):inventoryProductFields(product))+
        '<p class="inventory-error" role="alert" data-inventory-error></p>'+
        '<footer><button type="button" class="btn btn-outline" data-inventory-close>Cancelar</button>'+
        '<button type="submit" class="btn btn-primary">'+(isStock?'Salvar estoque':editing?'Salvar produto':'Cadastrar produto')+'</button></footer></form>';
      const form=dialog.querySelector('form'), submit=form.querySelector('[type="submit"]');
      const error=form.querySelector('[data-inventory-error]');
      const closeButtons=[...dialog.querySelectorAll('[data-inventory-close]')];
      let saving=false, photoPending=false;
      let uploadPath, uploadedUrl, preparedPhoto, selection=0;
      const requestId=editing?product.id:crypto.randomUUID();
      dialog.oncancel=event=>{if(saving) event.preventDefault();};
      closeButtons.forEach(button=>button.onclick=()=>{if(!saving) dialog.close();});
      const photo=form.elements.photo;
      if(photo){
        const choose=form.querySelector('[data-choose-photo]'), label=form.querySelector('[data-photo-name]');
        const preview=form.querySelector('[data-product-photo-preview]'), initial=preview.getAttribute('src');
        choose.onclick=()=>photo.click();
        photo.onchange=async ()=>{
          const request=++selection,file=photo.files[0];
          uploadPath=uploadedUrl=preparedPhoto=undefined;
          if(!file) return;
          photoPending=true;
          submit.disabled=true;
          label.textContent='Preparando a prévia...';
          try{
            const image=await prepareTotemImage(file,900);
            if(request!==selection) return;
            preparedPhoto=image;
            preview.src=image;
            preview.hidden=false;
            label.textContent='Foto selecionada.';
          }catch(failure){
            if(request!==selection) return;
            photo.value='';
            if(initial) preview.src=initial;
            else preview.removeAttribute('src');
            preview.hidden=!initial;
            label.textContent='Não foi possível abrir a foto. Escolha outro arquivo.';
          }finally{
            if(request===selection){photoPending=false;submit.disabled=false;}
          }
        };
      }
      form.onsubmit=async event=>{
        event.preventDefault();
        if(saving||photoPending||!form.reportValidity()) return;
        const fd=new FormData(form);
        const name=String(fd.get('name')||'').trim();
        if(!isStock&&!name){error.textContent='Informe o nome do produto.';form.elements.name.focus();return;}
        const stock=form.elements.stock?.valueAsNumber;
        const lowStock=form.elements.low_stock_threshold?.valueAsNumber;
        saving=true;
        const controls=[...form.elements,...closeButtons];
        const disabled=controls.map(control=>control.disabled);
        controls.forEach(control=>control.disabled=true);
        error.textContent='';
        try{
          if(isStock){
            const result=await db.rpc("lacorte_admin_set_product_stock",{
              p_product_id: product.id,p_expected_stock: Number(product.stock_quantity),
              p_stock: stock,p_low_stock_threshold: lowStock === Number(product.low_stock_threshold) ? null : lowStock
            });
            if(result.error) throw result.error;
            await saved('Estoque atualizado. Saldo de '+Number(result.data)+' un.',String(product.id),'stock');
            return;
          }
          const description=String(fd.get('description')||'').trim()||null;
          const sku=String(fd.get('sku')||'').trim()||null;
          const price=Number(fd.get('price')), commissionPercent=Number(fd.get('commission_percent'));
          if(preparedPhoto){
            uploadPath ||= crypto.randomUUID()+'.webp';
            uploadedUrl ||= await uploadAdminProductPhoto(preparedPhoto, uploadPath);
          }
          const values={name,description,sku,price,commission_percent:commissionPercent,
            active:editing?fd.get('active')==='on':true,...(uploadedUrl?{image_url:uploadedUrl}:{})};
          const result=editing
            ? await db.from("lacorte_products").update(values).eq('id',product.id)
            : await db.rpc("lacorte_admin_create_product_with_stock",{
                p_product_id:requestId,p_name:name,p_description:description,p_sku:sku,p_price:price,
                p_commission_percent:commissionPercent,p_image_url:uploadedUrl||null,
                p_stock:stock,p_low_stock_threshold:lowStock
              });
          if(result.error) throw result.error;
          await saved(editing?'Produto atualizado.':'Produto cadastrado com estoque inicial.',String(requestId),'edit');
        }catch(failure){
          error.textContent=failure.code==='23505'?'Esse código já está em uso.':(failure.message||'Não foi possível salvar. Tente novamente.');
          if(failure.code==='40001') void refreshStock();
        }finally{
          saving=false;
          controls.forEach((control,index)=>control.disabled=disabled[index]);
        }
      };
      async function refreshStock(){
        const fresh=await db.from('lacorte_products').select('stock_quantity,low_stock_threshold').eq('id',product.id).single();
        if(fresh.error||!dialog.open||!form.isConnected) return;
        product.stock_quantity=fresh.data.stock_quantity;
        product.low_stock_threshold=fresh.data.low_stock_threshold;
        form.elements.stock.value=String(product.stock_quantity);
        form.elements.low_stock_threshold.value=String(product.low_stock_threshold);
        drawCards();
      }
      dialog.showModal();
      form.querySelector('input:not([type="file"])')?.focus();
    }
    target.querySelector('[data-inventory-new]').onclick=()=>openEditor('new');
    grid.onclick=event=>{
      const trigger=event.target.closest('[data-inventory-edit],[data-inventory-stock]');
      if(!trigger) return;
      const id=trigger.dataset.inventoryEdit||trigger.dataset.inventoryStock;
      const product=productById.get(id);
      if(product) openEditor(trigger.dataset.inventoryStock?'stock':'edit',product);
    };
  } catch(error){
    if(!isCurrent()) return;
    target.innerHTML='<section class="summary"><p role="alert">'+safe(error.message)+'</p><button type="button" class="btn btn-outline">Tentar novamente</button></section>';
    target.querySelector('button').onclick=()=>renderAdminProducts(embedded);
  }
}

const expensePaymentMethods = {
  dinheiro: "Dinheiro",
  pix: "Pix",
  debito: "Cartão de débito",
  credito: "Cartão de crédito"
};

function expenseDateLabel(date){
  return date.split("-").reverse().join("/");
}

function expenseAmountField(value=""){
  return '<label>Valor (R$)<input name="amount" inputmode="decimal" required maxlength="10" pattern="[0-9]+([.,][0-9]{1,2})?" placeholder="0,00" value="'+safe(value)+'"></label>';
}

function expensePaymentFields(today){
  return '<fieldset><legend>Forma de pagamento</legend><div class="expense-payment-options">'+
    Object.entries(expensePaymentMethods).map(([method,label],index)=>
      '<label><input type="radio" name="payment_method" value="'+method+'" required'+(index===0?' checked':'')+'><span>'+label+'</span></label>'
    ).join("")+'</div></fieldset>'+
    '<label>Data do pagamento<input type="date" name="paid_on" value="'+today+'" max="'+today+'" required></label>';
}

async function loadExpensePages(query){
  const rows = [];
  const pageSize = 500;
  for(let offset=0;;offset+=pageSize){
    const {data,error} = await query().range(offset,offset+pageSize-1);
    if(error) throw error;
    rows.push(...data);
    if(data.length < pageSize) return rows;
  }
}

function expenseMonthSummary(rows,bills,start,end,variableBills=[]){
  const paid = rows.filter(row=>row.paid_on>=start && row.paid_on<=end);
  const paidByCategory = {fixed:0,variable:0,standalone:0};
  for(const row of paid){
    const category = row.fixed_bill_id ? "fixed" : row.variable_bill_id ? "variable" : "standalone";
    paidByCategory[category] += row.amount_cents;
  }
  const paymentsByBill = new Map(rows.filter(row=>row.bill_month===start).map(row=>[row.fixed_bill_id,row]));
  const pending = [...bills.filter(bill=>!paymentsByBill.has(bill.id)),...variableBills.filter(bill=>!bill.payment)];
  return {
    paid,
    paymentsByBill,
    paidByCategory,
    paidCents:paidByCategory.fixed+paidByCategory.variable+paidByCategory.standalone,
    pendingCents:pending.reduce((total,bill)=>total+bill.amount_cents,0)
  };
}

const meReceiptLabels = {pix:"Pix",credito:"Crédito",debito:"Débito",dinheiro:"Dinheiro",cartao:"Cartão sem tipo informado",nao_identificado:"Sem forma identificada"};
const cardFeeRates = {credito:315,debito:137};

function summarizeMeReceipts(completedRows,paymentLines,standaloneSales,plans=[]){
  const receivedByMethod = {pix:0,credito:0,debito:0,dinheiro:0,cartao:0,nao_identificado:0};
  const cardFees = {credito:0,debito:0};
  const normalizeMethod = method => {
    const value = String(method || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
    if(["pix","credito","debito","dinheiro"].includes(value)) return value;
    if(["cartao","cartão"].includes(value)) return "cartao";
    return "nao_identificado";
  };
  const add = (method,amount)=>{
    const normalized = normalizeMethod(method);
    const cents = Math.round(Number(amount || 0)*100);
    receivedByMethod[normalized] += cents;
    if(Object.hasOwn(cardFeeRates,normalized)) cardFees[normalized] += Math.round(cents*cardFeeRates[normalized]/10000);
  };
  for(const row of completedRows){
    const lines = paymentLines[row.id];
    if(lines?.length){
      for(const line of lines) add(line.payment_method,line.amount);
    }else{
      add(row.payment_method,row.total_amount);
    }
  }
  for(const sale of standaloneSales) add(sale.payment_method,sale.total_amount);
  for(const plan of plans) add(plan.payment_method,plan.monthly_price);
  const totalCents = Object.values(receivedByMethod).reduce((total,cents)=>total+cents,0);
  const taxableElectronicCents = receivedByMethod.pix+receivedByMethod.credito+receivedByMethod.debito;
  const reserveCents = Math.round(taxableElectronicCents*6/100);
  const afterReserveCents = totalCents-reserveCents;
  const cardFeeCents = cardFees.credito+cardFees.debito;
  return {receivedByMethod,totalCents,reserveCents,afterReserveCents,
    creditFeeCents:cardFees.credito,debitFeeCents:cardFees.debito,cardFeeCents,
    afterAllFeesCents:afterReserveCents-cardFeeCents};
}

async function renderAdminExpenses(target){
  if(state.role !== "admin") return;
  const mounted = openAdminSection(target,"expenses","Controle de gastos","");
  const today = localQueueDate();
  const thisMonth = today.slice(0,7);
  mounted.innerHTML = '<section class="expense-workspace" aria-label="Controle de gastos">'+
    '<label class="expense-month">Mês de referência<input type="month" data-expense-month value="'+thisMonth+'"></label>'+
    '<div class="expense-tabs" role="group" aria-label="Seções do controle de gastos">'+
    '<button type="button" class="btn" data-expense-tab="expenses" aria-controls="expense-main-panel" aria-pressed="true">Gastos</button>'+
    '<button type="button" class="btn" data-expense-tab="me" aria-controls="expense-me-panel" aria-pressed="false">Resumo financeiro</button>'+
    '<button type="button" class="btn" data-expense-tab="advances" aria-controls="expense-advances-panel" aria-pressed="false">Adiantamentos do José</button></div>'+
    '<div class="expense-panel" id="expense-main-panel" data-expense-panel="expenses">'+
    '<div class="expense-metrics"><div>Já saiu do caixa<strong data-expense-paid>—</strong></div>'+
    '<div>A pagar no mês<strong data-expense-pending>—</strong></div>'+
    '<div class="expense-paid-categories" role="group" aria-label="Já saiu do caixa por categoria">'+
    '<div>Contas fixas<strong data-paid-category="fixed">—</strong></div>'+
    '<div>Contas variáveis<strong data-paid-category="variable">—</strong></div>'+
    '<div>Gastos pagos<strong data-paid-category="standalone">—</strong></div></div></div>'+
    '<h3>Registrar gasto</h3><form class="expense-form expense-card" data-expense-form>'+
    '<div class="expense-form-fields"><label>Descrição<input name="description" required maxlength="120" placeholder="Ex.: Compra de açúcar"></label>'+
    expenseAmountField()+'</div>'+expensePaymentFields(today)+
    '<div class="expense-form-actions"><button type="submit" class="btn btn-primary">Registrar gasto</button></div>'+
    '<p class="expense-status" role="status"></p></form>'+
    '<section><div class="expense-section-heading"><h3>Contas fixas</h3><button type="button" class="btn" data-expense-new-bill>+ Nova conta fixa</button></div>'+
    '<div class="expense-card" data-expense-bills></div></section>'+
    '<section><div class="expense-section-heading"><h3>Contas variáveis</h3><button type="button" class="btn" data-expense-new-variable>+ Nova conta variável</button></div>'+
    '<div class="expense-card" data-expense-variable-bills></div></section>'+
    '<section><h3>Gastos pagos</h3><div class="expense-card" data-expense-history></div></section>'+
    '<p class="expense-note">O total de saídas considera a data do pagamento.</p>'+
    '<p class="expense-status" role="status" data-expense-status></p></div>'+
    '<section class="expense-panel" id="expense-me-panel" data-expense-panel="me" aria-label="Resumo financeiro" hidden>'+
    '<div class="expense-me-metrics"><div class="expense-card">Total recebido<strong data-me-metric="totalCents">—</strong></div>'+
    '<div class="expense-card">Reserva ME · 6%<strong data-me-metric="reserveCents">—</strong></div>'+
    '<div class="expense-card">Após ME · 6%<strong data-me-metric="afterReserveCents">—</strong></div>'+
    '<div class="expense-card">Líquido após taxas<strong data-me-metric="afterAllFeesCents">—</strong></div></div>'+
    '<div class="expense-card"><h3>Taxas da máquina</h3><ul class="expense-list">'+
    Object.entries(cardFeeRates).map(([method,rate])=>
      '<li><span>'+meReceiptLabels[method]+' · '+(rate/10000).toLocaleString("pt-BR",{style:"percent",maximumFractionDigits:2})+'</span>'+
      '<strong data-me-metric="'+(method==="credito"?"creditFeeCents":"debitFeeCents")+'">—</strong></li>'
    ).join("")+
    '<li><span>Total das taxas da máquina</span><strong data-me-metric="cardFeeCents">—</strong></li></ul></div>'+
    '<div class="expense-card" data-me-receipts></div>'+
    '<p class="expense-note">Recebimentos do mês em atendimentos concluídos, vendas de produtos e planos pagos. O líquido considera a reserva ME de 6% sobre Pix e cartões e as taxas informadas da máquina; ainda não desconta comissões nem despesas da barbearia.</p>'+
    '<p class="expense-note" data-card-type-note hidden>Cartões sem indicação de crédito ou débito entram no total recebido com taxa da máquina pendente.</p>'+
    '<p class="expense-status" role="status" data-receipts-status></p></section>'+
    '<section class="expense-panel" id="expense-advances-panel" data-expense-panel="advances" aria-label="Adiantamentos do José" hidden>'+
    '<div class="expense-me-metrics"><div class="expense-card">Total neste mês<strong data-advance-month-total>—</strong></div>'+
    '<div class="expense-card">Total acumulado<strong data-advance-all-total>—</strong></div></div>'+
    '<h3>Registrar adiantamento ou empréstimo</h3><form class="expense-form expense-card" data-advance-form>'+
    '<div class="expense-form-fields"><label>Data<input type="date" name="taken_on" required value="'+today+'"></label>'+
    '<label>Valor (R$)<input name="amount" type="number" min="0.01" max="999999.99" step="0.01" required placeholder="0,00"></label></div>'+
    '<label>Observação (opcional)<input name="description" maxlength="160" placeholder="Ex.: Adiantamento da semana"></label>'+
    '<div class="expense-form-actions"><button type="submit" class="btn btn-primary">Registrar retirada</button></div>'+
    '<p class="expense-status" role="status" data-advance-status></p></form>'+
    '<section><h3>Histórico de retiradas</h3><div class="expense-card" data-advance-history>Carregando…</div></section>'+
    '<p class="expense-note">Controle administrativo dos valores entregues ao José. Não altera automaticamente comissões nem os totais de recebimentos.</p></section>'+
    '<dialog class="expense-dialog" aria-labelledby="expense-dialog-title"></dialog></section>';

  const workspace = mounted.querySelector(".expense-workspace");
  const month = workspace.querySelector("[data-expense-month]");
  const billsList = workspace.querySelector("[data-expense-bills]");
  const variableBillsList = workspace.querySelector("[data-expense-variable-bills]");
  const history = workspace.querySelector("[data-expense-history]");
  const paidMetric = workspace.querySelector("[data-expense-paid]");
  const categoryMetrics = workspace.querySelectorAll("[data-paid-category]");
  const pendingMetric = workspace.querySelector("[data-expense-pending]");
  const status = workspace.querySelector("[data-expense-status]");
  const dialog = workspace.querySelector("dialog");
  const tabs = workspace.querySelectorAll("[data-expense-tab]");
  const panels = workspace.querySelectorAll("[data-expense-panel]");
  const meMetrics = workspace.querySelectorAll("[data-me-metric]");
  const meReceipts = workspace.querySelector("[data-me-receipts]");
  const receiptStatuses = workspace.querySelectorAll("[data-receipts-status]");
  const cardTypeNote = workspace.querySelector("[data-card-type-note]");
  const advanceHistory = workspace.querySelector("[data-advance-history]");
  const advanceForm = workspace.querySelector("[data-advance-form]");
  const advanceStatus = workspace.querySelector("[data-advance-status]");
  const advanceMonthTotal = workspace.querySelector("[data-advance-month-total]");
  const advanceAllTotal = workspace.querySelector("[data-advance-all-total]");
  let loadVersion = 0;
  let meLoadVersion = 0;
  let activeTab = "expenses";

  function monthStart(){
    return (month.value || thisMonth)+"-01";
  }

  function monthRange(){
    const start = monthStart();
    const [year,monthNumber] = start.split("-").map(Number);
    const lastDay = new Date(year,monthNumber,0,12).getDate();
    return {start,end:start.slice(0,8)+lastDay,lastDay};
  }

  async function refreshAdvances(){
    advanceStatus.textContent = "";
    advanceHistory.textContent = "Carregando…";
    try{
      const result = await loadExpensePages(()=>db.from("lacorte_jose_advances")
        .select("id,taken_on,amount_cents,description,created_at,settled_at").order("taken_on",{ascending:false}).order("created_at",{ascending:false}));
      if(!workspace.isConnected || state.role!=="admin") return;
      const selectedMonth = month.value || thisMonth;
      const selected = result.filter(row=>String(row.taken_on).slice(0,7)===selectedMonth);
      const monthCents = selected.reduce((sum,row)=>sum+Number(row.amount_cents||0),0);
      const allCents = result.reduce((sum,row)=>sum+Number(row.amount_cents||0),0);
      advanceMonthTotal.textContent = money(monthCents/100);
      advanceAllTotal.textContent = money(allCents/100);
      advanceHistory.innerHTML = selected.length ? '<ul class="expense-list">'+selected.map(row=>
        '<li><div><strong>José · '+(row.settled_at?'QUITADO':'PENDENTE')+'</strong><small>'+expenseDateLabel(row.taken_on)+(row.description?' · '+safe(row.description):'')+(row.settled_at?' · Quitado em '+expenseDateLabel(String(row.settled_at).slice(0,10)):'')+'</small></div><div><strong>'+money(row.amount_cents/100)+'</strong>'+(row.settled_at?'':' <button type="button" class="btn btn-primary" data-advance-settle="'+safe(row.id)+'">Quitar</button>')+'</div></li>'
      ).join("")+'</ul>' : "Nenhum adiantamento registrado neste mês.";
    }catch(error){
      advanceHistory.textContent = "Não foi possível carregar os adiantamentos: "+error.message;
    }
  }

  async function refreshMe(){
    const version = ++meLoadVersion;
    const range = monthRange();
    if(range.end>today) range.end = today;
    const isCurrent = ()=>version===meLoadVersion && workspace.isConnected && state.role==="admin";
    receiptStatuses.forEach(status=>{status.textContent = "Carregando recebimentos…";});
    meReceipts.replaceChildren();
    meReceipts.hidden = true;
    cardTypeNote.hidden = true;
    meMetrics.forEach(metric=>{metric.textContent = "—";});
    try{
      const [rows,sales,plans] = await Promise.all([
        loadOverviewRows(range.start,range.end),
        loadStandaloneProductSales(range),
        loadExpensePages(()=>db.from("lacorte_customer_plans").select("monthly_price,payment_method")
          .gte("paid_at",range.start+"T00:00:00-03:00").lt("paid_at",reportShiftDate(range.end,1)+"T00:00:00-03:00")
          .order("id"))
      ]);
      if(!isCurrent()) return;
      const completed = rows.filter(row=>row.status==="completed");
      const lines = await loadAdminPaymentLines(completed.map(row=>row.id));
      if(!isCurrent()) return;
      const summary = summarizeMeReceipts(completed,lines,sales,plans);
      meMetrics.forEach(metric=>{metric.textContent = money(summary[metric.dataset.meMetric]/100);});
      cardTypeNote.hidden = summary.receivedByMethod.cartao===0;
      meReceipts.innerHTML = '<ul class="expense-list">'+Object.entries(summary.receivedByMethod)
        .filter(([method,cents])=>method!=="cartao" || cents!==0)
        .map(([method,cents])=>'<li><span>'+meReceiptLabels[method]+'</span><strong>'+money(cents/100)+'</strong></li>').join("")+'</ul>';
      meReceipts.hidden = false;
      receiptStatuses.forEach(status=>{status.textContent = "";});
    }catch(error){
      if(!isCurrent()) return;
      receiptStatuses.forEach(status=>{
        status.innerHTML = 'Não foi possível carregar os recebimentos. <button type="button" class="btn">Tentar novamente</button>';
        status.querySelector("button").onclick = refreshMe;
      });
    }
  }

  function renderBills(list,bills,type,start,emptyMessage){
    list.innerHTML = bills.length ? '<ul class="expense-list">'+bills.map(bill=>{
      const payment = bill.payment;
      const detail = payment ? "Pago em "+expenseDateLabel(payment.paid_on)+" · "+expensePaymentMethods[payment.payment_method] :
        (bill.due_on<today?"Venceu em ":"Vence em ")+expenseDateLabel(bill.due_on);
      return '<li><div><strong>'+safe(bill.description)+'</strong><small>'+detail+'</small></div>'+
        '<div><strong>'+money((payment?.amount_cents ?? bill.amount_cents)/100)+'</strong>'+
        (payment?'<small class="expense-settled">Pago</small>':
          '<button type="button" class="btn" data-pay-bill="'+safe(bill.id)+'">Registrar pagamento</button>')+'</div></li>';
    }).join("")+'</ul>' : emptyMessage;
    const billsById = new Map(bills.map(bill=>[bill.id,bill]));
    list.querySelectorAll("[data-pay-bill]").forEach(button=>{
      button.addEventListener("click",()=>openBillPayment(billsById.get(button.dataset.payBill),type,start));
    });
  }

  async function refresh(){
    const version = ++loadVersion;
    const {start,end,lastDay} = monthRange();
    const isCurrent = ()=>version===loadVersion && workspace.isConnected && state.role==="admin";
    status.textContent = "";
    paidMetric.textContent = pendingMetric.textContent = "—";
    categoryMetrics.forEach(metric=>{metric.textContent = "—";});
    billsList.textContent = variableBillsList.textContent = history.textContent = "Carregando…";
    try{
      const [bills,expenses,variableBills] = await Promise.all([
        loadExpensePages(()=>db.from("lacorte_fixed_bills").select("id,description,amount_cents,due_day")
          .lte("starts_on",start).order("due_day").order("id")),
        loadExpensePages(()=>db.from("lacorte_expenses").select("id,description,amount_cents,payment_method,paid_on,fixed_bill_id,variable_bill_id,bill_month")
          .or("and(paid_on.gte."+start+",paid_on.lte."+end+"),bill_month.eq."+start).order("paid_on",{ascending:false}).order("id")),
        loadExpensePages(()=>db.from("lacorte_variable_bills")
          .select("id,description,amount_cents,due_on,payment:lacorte_expenses!lacorte_expenses_variable_bill_id_fkey(amount_cents,payment_method,paid_on)")
          .gte("due_on",start).lte("due_on",end).order("due_on").order("id"))
      ]);
      if(!isCurrent()) return;
      const summary = expenseMonthSummary(expenses,bills,start,end,variableBills);
      paidMetric.textContent = money(summary.paidCents/100);
      categoryMetrics.forEach(metric=>{
        metric.textContent = money(summary.paidByCategory[metric.dataset.paidCategory]/100);
      });
      pendingMetric.textContent = money(summary.pendingCents/100);
      renderBills(billsList,bills.map(bill=>({
        ...bill,
        due_on:start.slice(0,8)+String(Math.min(lastDay,bill.due_day)).padStart(2,"0"),
        payment:summary.paymentsByBill.get(bill.id)
      })),"fixed",start,"Nenhuma conta fixa neste mês.");
      renderBills(variableBillsList,variableBills,"variable",start,"Nenhuma conta variável neste mês.");
      history.innerHTML = summary.paid.length ? '<ul class="expense-list">'+summary.paid.map(row=>
        '<li><div><strong>'+safe(row.description)+'</strong><small>'+expenseDateLabel(row.paid_on)+' · '+expensePaymentMethods[row.payment_method]+'</small></div>'+
        '<strong>'+money(row.amount_cents/100)+'</strong></li>'
      ).join("")+'</ul>' : "Nenhum gasto pago neste mês.";
    }catch(error){
      if(!isCurrent()) return;
      billsList.textContent = variableBillsList.textContent = history.textContent = "Dados indisponíveis.";
      status.innerHTML = 'Não foi possível carregar os gastos. <button type="button" class="btn">Tentar novamente</button>';
      status.querySelector("button").onclick = refresh;
    }
  }

  function bindExpenseForm(form,table,readValues,onSaved){
    const formStatus = form.querySelector(".expense-status");
    const submit = form.querySelector('[type="submit"]');
    const cancel = form.querySelector("[data-close]");
    let saving = false;
    let requestId;
    let previousValues;
    form.addEventListener("submit",async event=>{
      event.preventDefault();
      if(saving || state.role!=="admin") return;
      const fields = new FormData(form);
      const values = readValues(fields);
      values.amount_cents = Math.round(Number(fields.get("amount").replace(",","."))*100);
      if(!values.description || values.amount_cents<1 || values.amount_cents>99999999){
        formStatus.textContent = "Confira a descrição e o valor em reais.";
        return;
      }
      const snapshot = JSON.stringify(values);
      if(snapshot!==previousValues){
        requestId = crypto.randomUUID();
        previousValues = snapshot;
      }
      saving = submit.disabled = true;
      if(cancel) cancel.disabled = true;
      formStatus.textContent = "Salvando…";
      try{
        const result = await db.from(table).upsert({id:requestId,...values},{onConflict:"id",ignoreDuplicates:true});
        if(result.error) throw result.error;
      }catch(error){
        formStatus.textContent = error.code==="23505"
          ? "Já existe um pagamento registrado para esta conta."
          : "Não foi possível salvar. Tente novamente.";
        if(error.code==="23505") void refresh();
        return;
      }finally{
        saving = submit.disabled = false;
        if(cancel) cancel.disabled = false;
      }
      previousValues = null;
      formStatus.textContent = "Registro salvo.";
      onSaved(values);
      void refresh();
    });
  }

  function paymentValues(fields){
    return {paid_on:fields.get("paid_on"),payment_method:fields.get("payment_method")};
  }

  function openExpenseDialog(title,contents,submitLabel,table,readValues,onSaved){
    dialog.innerHTML = '<form class="expense-form"><h3 id="expense-dialog-title">'+title+'</h3>'+contents+
      '<p class="expense-status" role="status"></p>'+
      '<div class="expense-form-actions"><button type="button" class="btn" data-close>Cancelar</button>'+
      '<button type="submit" class="btn btn-primary">'+submitLabel+'</button></div></form>';
    const form = dialog.querySelector("form");
    dialog.querySelector("[data-close]").onclick = ()=>dialog.close();
    dialog.oncancel = event=>{if(form.querySelector('[type="submit"]').disabled) event.preventDefault();};
    bindExpenseForm(form,table,readValues,values=>{
      dialog.close();
      if(onSaved) onSaved(values);
    });
    dialog.showModal();
  }

  function openNewBill(type){
    const start = monthStart();
    const variable = type==="variable";
    const title = variable?"Nova conta variável":"Nova conta fixa";
    const example = variable?"Manutenção da máquina":"Aluguel";
    const due = start.slice(0,7)===thisMonth?today:start;
    const fields = '<label>Nome da conta<input name="description" required maxlength="120" placeholder="Ex.: '+example+'"></label>'+
      expenseAmountField()+(variable?
        '<label>Vencimento<input type="date" name="due_on" value="'+due+'" required></label>':
        '<label>Dia do vencimento<input type="number" name="due_day" min="1" max="31" step="1" required></label>'+
        '<p>A conta se repete todo mês a partir de '+start.slice(5,7)+'/'+start.slice(0,4)+'.</p>');
    openExpenseDialog(title,fields,"Salvar conta",variable?"lacorte_variable_bills":"lacorte_fixed_bills",data=>({
      description:data.get("description").trim(),
      ...(variable?{due_on:data.get("due_on")}:{due_day:Number(data.get("due_day")),starts_on:start})
    }),variable?values=>{month.value=values.due_on.slice(0,7);}:null);
  }

  function openBillPayment(bill,type,start){
    const fields = '<p>'+safe(bill.description)+' · Vencimento em '+expenseDateLabel(bill.due_on)+'</p>'+
      expenseAmountField((bill.amount_cents/100).toFixed(2).replace(".",","))+expensePaymentFields(today);
    const billReference = type==="variable"?{variable_bill_id:bill.id}:{fixed_bill_id:bill.id,bill_month:start};
    openExpenseDialog("Registrar pagamento",fields,"Confirmar pagamento","lacorte_expenses",data=>({
      description:bill.description,...billReference,...paymentValues(data)
    }));
  }

  const form = workspace.querySelector("[data-expense-form]");
  bindExpenseForm(form,"lacorte_expenses",fields=>({
    description:fields.get("description").trim(),...paymentValues(fields)
  }),()=>form.reset());
  month.addEventListener("change",()=>{
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month.value)) month.value = thisMonth;
    if(activeTab==="expenses") void refresh();
    else if(activeTab==="advances") void refreshAdvances();
    else void refreshMe();
  });
  tabs.forEach(tab=>tab.addEventListener("click",()=>{
    if(activeTab===tab.dataset.expenseTab) return;
    activeTab = tab.dataset.expenseTab;
    tabs.forEach(button=>button.setAttribute("aria-pressed",String(button===tab)));
    panels.forEach(panel=>{panel.hidden = panel.dataset.expensePanel!==activeTab;});
    if(activeTab==="expenses") void refresh();
    else if(activeTab==="advances") void refreshAdvances();
    else void refreshMe();
  }));
  workspace.querySelector("[data-expense-new-bill]").onclick = ()=>openNewBill("fixed");
  workspace.querySelector("[data-expense-new-variable]").onclick = ()=>openNewBill("variable");
  advanceForm.addEventListener("submit",async event=>{
    event.preventDefault();
    if(state.role!=="admin") return;
    const submit=advanceForm.querySelector('[type="submit"]');
    const takenOn=advanceForm.elements.taken_on.value;
    const amount=Number(advanceForm.elements.amount.value);
    const description=advanceForm.elements.description.value.trim();
    const amountCents=Math.round(amount*100);
    if(!takenOn || takenOn>today || !Number.isFinite(amountCents) || amountCents<1 || amountCents>99999999){
      advanceStatus.textContent="Confira a data e o valor do adiantamento.";return;
    }
    submit.disabled=true;advanceStatus.textContent="Salvando…";
    try{
      const saved=await db.from("lacorte_jose_advances").insert({taken_on:takenOn,amount_cents:amountCents,description});
      if(saved.error) throw saved.error;
      advanceForm.elements.amount.value="";advanceForm.elements.description.value="";
      advanceStatus.textContent="Adiantamento registrado.";
      await refreshAdvances();
    }catch(error){advanceStatus.textContent="Não foi possível registrar: "+error.message;}
    finally{submit.disabled=false;}
  });
  advanceHistory.addEventListener("click",async event=>{
    const button=event.target.closest("[data-advance-settle]");
    if(!button || state.role!=="admin") return;
    const advanceId=button.dataset.advanceSettle;
    button.disabled=true;
    advanceStatus.textContent="Registrando quitação…";
    try{
      const saved=await db.from("lacorte_jose_advances")
        .update({settled_at:new Date().toISOString()})
        .eq("id",advanceId).is("settled_at",null).select("id");
      if(saved.error) throw saved.error;
      if(!saved.data || !saved.data.length) throw new Error("Este adiantamento já foi quitado ou não está disponível.");
      advanceStatus.textContent="Adiantamento marcado como quitado.";
      await refreshAdvances();
    }catch(error){
      advanceStatus.textContent="Não foi possível quitar o adiantamento: "+error.message;
      button.disabled=false;
    }
  });
  await refresh();
}

async function renderAdminPlans(target){
  if(state.role !== "admin") return;
  const embedded = target;
  target = openAdminSection(target, "plans", "Planos e assinaturas",
    "Cadastre planos e controle as assinaturas dos clientes.",
    "Ativação manual após confirmar o pagamento fora do site. Nenhuma cobrança é feita aqui.");
  const isCurrent = showAdminLoading(target, "Carregando planos e assinaturas...");
  try {
    const results = await Promise.all([
      db.from("lacorte_plans").select("id,name,description,monthly_price,benefits,active").eq("active",true).order("created_at", {ascending:false}),
      db.from("customers").select("id,first_name,last_name,phone,email,deleted_at").order("first_name"),
      db.from("lacorte_customer_plans").select("*").order("created_at", {ascending:false}),
      db.from("services").select("id,name,price").eq("active",true).order("name")
    ]);
    const queryErrors = results.map((r,i)=>r.error ? ["planos","clientes","assinaturas","serviços"][i]+": "+r.error.message : "").filter(Boolean);
    const rows = results[0].data || [];
    const customers = results[1].data || [];
    const subscriptions = results[2].data || [];
    const services = results[3].data || [];
    const localDateString = function(date){
      return date.getFullYear()+"-"+String(date.getMonth()+1).padStart(2,"0")+"-"+String(date.getDate()).padStart(2,"0");
    };
    const todayString = localQueueDate();
    const expiredSubscriptions = subscriptions.filter(function(sub){
      return sub.status === "active" && sub.expires_at && sub.expires_at < todayString;
    });
    if(!isCurrent()) return;
    for(const expiredSub of expiredSubscriptions){
      const expiryUpdate = await db.from("lacorte_customer_plans")
        .update({status:"expired",updated_at:new Date().toISOString()})
        .eq("id",expiredSub.id).eq("status","active");
      if(expiryUpdate.error) console.warn("Não foi possível atualizar assinatura vencida:",expiryUpdate.error.message);
      else expiredSub.status = "expired";
    }
    const customerById = {};
    customers.forEach(function(c){ customerById[c.id] = c; });
    let html = queryErrors.length ? '<section class="summary admin-error"><strong>Alguns dados dos planos não carregaram.</strong><p>'+safe(queryErrors.join(" • "))+'</p><p>As opções de gestão continuam disponíveis; tente atualizar a tela após corrigir a consulta.</p></section>' : "";
    const sevenDaysDate = new Date();
    sevenDaysDate.setDate(sevenDaysDate.getDate()+7);
    const sevenDaysString = localDateString(sevenDaysDate);
    const activeSubscriptions = subscriptions.filter(function(sub){
      return sub.status === "active" && sub.expires_at && sub.expires_at >= todayString;
    });
    const expiringSoonCount = activeSubscriptions.filter(function(sub){
      return sub.expires_at <= sevenDaysString;
    }).length;
    const expiredCount = subscriptions.filter(function(sub){
      return sub.status === "expired" || (sub.expires_at && sub.expires_at < todayString);
    }).length;
    html += '<section class="summary"><div class="lc-plan-actions"><button type="button" class="btn btn-primary admin-reveal-button" data-reveal="activate-plan">+ ATIVAR ASSINATURA</button><button type="button" class="btn btn-secondary" data-create-subscription>+ CRIAR ASSINATURA</button><button type="button" class="btn btn-secondary admin-list-toggle" data-list-toggle="plan-list-items">VER PLANOS CADASTRADOS</button><button type="button" class="btn btn-secondary admin-list-toggle" data-list-toggle="subscription-history">VER CLIENTES COM PLANO</button></div></section><div id="activate-plan-wrap" class="admin-reveal-content" hidden style="display:none"><section class="summary"><h3>ATIVAR ASSINATURA</h3><p class="muted">Confirme o pagamento antes de ativar.</p>';
    if(!customers.length) html += '<p class="muted" role="status">Nenhum cliente cadastrado. Cadastre um cliente antes de ativar uma assinatura.</p>';
    else if(!rows.some(function(p){return p.active;})) html += '<p class="muted">Cadastre e ative pelo menos um plano antes de ativar assinaturas.</p>';
    else {
      const today = new Date(localQueueDate()+"T12:00:00");
      const dateValue = function(d){ return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"); };
      const nextMonth = new Date(today.getFullYear(),today.getMonth()+1,today.getDate());
      html += '<form id="activate-customer-plan" class="admin-form">' +
        '<label>Cliente</label><select name="customer_id" required><option value="">Selecione o cliente</option>' +
        customers.filter(c=>!c.deleted_at).map(function(c){return '<option value="'+safe(c.id)+'">'+safe(c.first_name+' '+c.last_name)+' • '+safe(c.phone || c.email || '')+'</option>';}).join('') +
        '</select><label>Plano</label><select name="plan_id" required><option value="">Selecione o plano</option>' +
        rows.filter(function(p){return p.active;}).map(function(p){return '<option value="'+safe(p.id)+'">'+safe(p.name)+' • '+money(p.monthly_price)+'</option>';}).join('') +
        '</select><label>Serviço incluído no plano</label><select name="included_service_id" required><option value="">Selecione o serviço contratado</option>' + services.map(function(s){return '<option value="'+safe(s.id)+'">'+safe(s.name)+' • '+money(Number(s.price))+'</option>';}).join('') + '</select><label>Quantidade de serviços incluídos</label><input name="included_cuts" type="number" min="1" max="999" step="1" required value="1">' +
        '<small class="muted">O saldo será usado somente quando este serviço for finalizado.</small>' +
        '<label>Início da assinatura</label><input name="start_date" type="date" required value="'+dateValue(today)+'">' +
        '<label>Vencimento</label><input name="expires_at" type="date" required value="'+dateValue(nextMonth)+'">' +
        '<label>Pagamento confirmado por</label><select name="payment_method" required><option value="">Selecione</option><option>InfinitePay</option><option>Pix</option><option>Dinheiro</option><option value="Crédito">Cartão de crédito</option><option value="Débito">Cartão de débito</option><option>Cartão</option><option>Outro</option></select>' +
        '<label>Observação (opcional)</label><input name="notes" maxlength="500" placeholder="Ex.: comprovante conferido">' +
        '<button class="btn btn-primary" type="submit">ATIVAR ASSINATURA</button></form>';
    }
    html += '</section></div>';
    html += '<div id="subscription-history" class="admin-reveal-content" hidden style="display:none"><section class="summary"><h3>CLIENTES COM PLANO</h3><p class="muted">Assinaturas ativas e histórico de assinaturas.</p>';
    html += '<label for="subscription-history-search">Buscar no histórico</label><input id="subscription-history-search" type="search" placeholder="Nome do cliente, telefone ou plano">';
    if(!subscriptions.length) html += '<p class="muted" role="status">Nenhum cliente com assinatura cadastrada. Para cadastrar uma, clique em ATIVAR ASSINATURA.</p>';
    subscriptions.forEach(function(sub){
      const c = customerById[sub.customer_id] || {};
      const customerName = (c.first_name || "Cliente")+' '+(c.last_name || "");
      const remaining = Math.max(0,Number(sub.included_cuts)-Number(sub.used_cuts));
      const statusLabel = ({active:"Ativa",expired:"Vencida",exhausted:"Cortes esgotados",suspended:"Suspensa"})[sub.status] || sub.status;
      const todayDate = new Date(todayString+"T00:00:00");
      const expiryDate = sub.expires_at ? new Date(sub.expires_at+"T00:00:00") : null;
      const daysRemaining = expiryDate ? Math.ceil((expiryDate-todayDate)/86400000) : null;
      const isExpired = sub.status === "expired" || (sub.expires_at && sub.expires_at < todayString);
      const expiryNotice = isExpired
        ? '<p class="notice"><strong>ASSINATURA VENCIDA:</strong> Esta assinatura passou da data de validade.</p>'
        : sub.status === "active" && daysRemaining !== null && daysRemaining >= 0 && daysRemaining <= 7
          ? '<p class="notice"><strong>ATENÇÃO:</strong> '+(daysRemaining === 0 ? "A assinatura vence hoje." : "A assinatura vence em "+daysRemaining+" dia(s).")+'</p>'
          : "";
      const searchText = [customerName,c.phone || "",c.email || "",sub.plan_name || "",statusLabel].join(" ").toLowerCase();
      const paidDate = sub.paid_at ? new Date(sub.paid_at).toLocaleString("pt-BR") : "Não informado";
      html += '<article class="summary admin-item" data-subscription-history-card data-search="'+safe(searchText)+'"><h3>'+safe(sub.plan_name)+'</h3><p><strong>Cliente:</strong> '+safe(customerName)+'</p><p><strong>Telefone:</strong> '+safe(c.phone || "—")+'</p><p><strong>Serviço contratado:</strong> '+safe(services.find(function(s){return s.id===sub.included_service_id;})?.name || "Não definido")+'</p>'+(sub.included_service_id?'':'<label>Definir serviço contratado<select data-subscription-service="'+safe(sub.id)+'"><option value="">Selecione o serviço</option>'+services.map(function(s){return '<option value="'+safe(s.id)+'">'+safe(s.name)+' • '+money(Number(s.price))+'</option>';}).join('')+'</select></label><button type="button" class="btn btn-primary" data-save-subscription-service="'+safe(sub.id)+'">SALVAR SERVIÇO DO PLANO</button>')+'<p><strong>Período:</strong> '+safe(sub.start_date)+' até '+safe(sub.expires_at)+'</p>'+expiryNotice+'<p><strong>Serviços:</strong> '+Number(sub.used_cuts)+' usados • '+remaining+' restantes de '+Number(sub.included_cuts)+'</p><p><strong>Valor:</strong> '+money(sub.monthly_price)+' • <strong>Pagamento:</strong> '+safe(sub.payment_method || "—")+'</p><p><strong>Pagamento registrado:</strong> '+safe(paidDate)+'</p><p><strong>Status:</strong> '+safe(statusLabel)+'</p>';
      if(sub.notes) html += '<p><strong>Observação:</strong> '+safe(sub.notes)+'</p>';
      if(sub.status === "active") html += '<button class="btn btn-secondary" type="button" data-suspend-plan="'+safe(sub.id)+'">SUSPENDER ASSINATURA</button>';
      if(sub.status === "suspended") html += '<button class="btn btn-primary" type="button" data-reactivate-plan="'+safe(sub.id)+'">REATIVAR ASSINATURA</button>';
      html += '</article>';
    });
    html += '</section></div>';
    html += '<div id="plan-list-items" class="admin-reveal-content" hidden style="display:none"><section class="summary"><h3>PLANOS CADASTRADOS</h3><button type="button" class="btn btn-primary admin-reveal-button" data-reveal="new-plan-form">+ ADICIONAR PLANO</button><div id="new-plan-form-wrap" class="admin-reveal-content" hidden><form id="new-plan-form" class="admin-form">' +
      '<label>Nome</label><input name="name" maxlength="100" required placeholder="Ex.: LaCorte Premium">' +
      '<label>Descrição</label><textarea name="description" maxlength="500" rows="3"></textarea>' +
      '<label>Valor mensal (R$)</label><input name="monthly_price" type="number" min="0" step="0.01" required>' +
      '<label>Benefícios (um por linha)</label><textarea name="benefits" rows="4" placeholder="4 cortes por mês&#10;Desconto em produtos"></textarea>' +
      '<button class="btn btn-primary" type="submit">CADASTRAR PLANO</button></form></div>';
    if(!rows.length) html += '<p class="muted">Nenhum plano cadastrado ainda.</p>';
    rows.forEach(function(p){
      const benefits = Array.isArray(p.benefits) ? p.benefits.join("\\n") : "";
      html += '<article class="summary admin-item lc-plan-item"><div class="manage-panel-heading"><div><strong>' + safe(p.name) + '</strong><p class="muted">' + money(Number(p.monthly_price || 0)) + ' / mês</p></div><div class="lc-plan-actions"><button class="btn btn-secondary" type="button" data-edit-plan="' + safe(p.id) + '">EDITAR</button><button class="btn btn-secondary" type="button" data-retire-plan="' + safe(p.id) + '">EXCLUIR</button></div></div><form class="admin-form" data-plan-form="' + safe(p.id) + '" hidden>' +
        '<label>Nome</label><input name="name" maxlength="100" required value="' + safe(p.name) + '">' +
        '<label>Descrição</label><textarea name="description" maxlength="500" rows="3">' + safe(p.description || "") + '</textarea>' +
        '<label>Valor mensal (R$)</label><input name="monthly_price" type="number" min="0" step="0.01" required value="' + Number(p.monthly_price) + '">' +
        '<label>Benefícios (um por linha)</label><textarea name="benefits" rows="4">' + safe(benefits) + '</textarea>' +
        '<label class="admin-check"><input name="active" type="checkbox" checked> Disponível para venda</label>' +
        '<button class="btn btn-primary" type="submit">SALVAR PLANO</button></form></article>';
    });
    html += '</section></div>';
    if(!isCurrent()) return;
    target.innerHTML = html;
    target.querySelectorAll('[data-reveal],[data-list-toggle]').forEach(function(button){
      button.addEventListener('click',function(){
        const id=button.dataset.reveal ? button.dataset.reveal+'-wrap' : button.dataset.listToggle;
        const section=target.querySelector('#'+id);
        if(!section) return;
        section.hidden=!section.hidden;
        section.style.display=section.hidden?"none":"block";
        const open=!section.hidden;
        if(button.dataset.reveal) button.textContent=open?'FECHAR':'+'+(button.dataset.reveal==='new-plan-form'?' ADICIONAR PLANO':' ATIVAR ASSINATURA');
        else button.textContent=open?'FECHAR':(id==='plan-list-items'?'VER PLANOS CADASTRADOS':'VER CLIENTES COM PLANO');
      });
    });
    const createSubscriptionButton = target.querySelector('[data-create-subscription]');
    if(createSubscriptionButton) createSubscriptionButton.addEventListener('click',function(){
      const plans = target.querySelector('#plan-list-items');
      const form = target.querySelector('#new-plan-form-wrap');
      if(!plans || !form) return;
      plans.hidden = false; plans.style.display = 'block';
      form.hidden = false; form.style.display = 'block';
      const listButton = target.querySelector('[data-list-toggle="plan-list-items"]');
      if(listButton) listButton.textContent = 'FECHAR';
      const formButton = target.querySelector('[data-reveal="new-plan-form"]');
      if(formButton) formButton.textContent = 'FECHAR';
      form.scrollIntoView({behavior:'smooth',block:'nearest'});
      form.querySelector('input[name="name"]')?.focus();
    });
    const activationForm = target.querySelector("#activate-customer-plan");
    if(activationForm) activationForm.addEventListener("submit", async function(e){
      e.preventDefault();
      const fd = new FormData(activationForm);
      const customerId = String(fd.get("customer_id") || "");
      const plan = rows.find(function(p){return p.id === String(fd.get("plan_id") || "");});
      const startDate = String(fd.get("start_date") || "");
      const expiresAt = String(fd.get("expires_at") || "");
      const includedServiceId = String(fd.get("included_service_id") || "");
      if(!customerId || !plan || !includedServiceId || !services.some(function(s){return s.id===includedServiceId;}) || !startDate || !expiresAt || expiresAt < startDate) return alert("Confira cliente, plano, serviço contratado e datas.");
      const includedCuts = Number(fd.get("included_cuts"));
      if(!Number.isInteger(includedCuts) || includedCuts < 1 || includedCuts > 999) return alert("Informe uma quantidade válida de serviços, entre 1 e 999.");
      const existing = await db.from("lacorte_customer_plans").select("id").eq("customer_id",customerId).eq("status","active").limit(1);
      if(existing.error) return alert("Não foi possível verificar assinaturas anteriores: "+existing.error.message);
      if(existing.data && existing.data.length) return alert("Este cliente já possui uma assinatura ativa. Suspenda a anterior antes de ativar outra.");
      const saved = await db.from("lacorte_customer_plans").insert({
        customer_id:customerId,plan_id:plan.id,plan_name:plan.name,monthly_price:plan.monthly_price,
        start_date:startDate,expires_at:expiresAt,included_service_id:includedServiceId,included_cuts:includedCuts,used_cuts:0,status:"active",
        paid_at:new Date().toISOString(),payment_method:String(fd.get("payment_method") || ""),
        notes:String(fd.get("notes") || "").trim()
      });
      if(saved.error) return alert("Erro ao ativar assinatura: "+saved.error.message);
      alert("Assinatura ativada. O pagamento foi registrado como confirmado manualmente.");
      if(target.isConnected) renderAdminPlans(embedded);
    });
    target.querySelectorAll("[data-save-subscription-service]").forEach(function(button){
      button.addEventListener("click",async function(){
        const select=target.querySelector('[data-subscription-service="'+button.dataset.saveSubscriptionService+'"]');
        const serviceId=select?.value||"";
        if(!services.some(function(s){return s.id===serviceId;})) return alert("Selecione o serviço contratado no plano.");
        button.disabled=true;
        const saved=await db.from("lacorte_customer_plans").update({included_service_id:serviceId,updated_at:new Date().toISOString()}).eq("id",button.dataset.saveSubscriptionService);
        if(saved.error){button.disabled=false;return alert("Não foi possível salvar o serviço do plano: "+saved.error.message);}
        if(target.isConnected) renderAdminPlans(embedded);
      });
    });
    target.querySelectorAll("[data-suspend-plan]").forEach(function(button){
      button.addEventListener("click", async function(){
        if(!confirm("Deseja suspender esta assinatura?")) return;
        const updated = await db.from("lacorte_customer_plans").update({status:"suspended",updated_at:new Date().toISOString()}).eq("id",button.dataset.suspendPlan);
        if(updated.error) return alert("Erro ao suspender: "+updated.error.message);
        if(target.isConnected) renderAdminPlans(embedded);
      });
    });
    target.querySelectorAll("[data-reactivate-plan]").forEach(function(button){
      button.addEventListener("click", async function(){
        const subscription = subscriptions.find(function(item){return item.id === button.dataset.reactivatePlan;});
        if(!subscription) return alert("Assinatura não encontrada. Atualize a página.");
        const today = localQueueDate();
        if(subscription.expires_at < today) return alert("Esta assinatura está vencida. Cadastre uma nova assinatura após confirmar o pagamento.");
        if(Number(subscription.used_cuts) >= Number(subscription.included_cuts)) return alert("Esta assinatura não possui cortes disponíveis. Não é possível reativar os benefícios.");
        const otherActive = await db.from("lacorte_customer_plans").select("id").eq("customer_id",subscription.customer_id).eq("status","active").neq("id",subscription.id).limit(1);
        if(otherActive.error) return alert("Não foi possível verificar outras assinaturas: "+otherActive.error.message);
        if(otherActive.data && otherActive.data.length) return alert("Este cliente já possui outra assinatura ativa.");
        if(!confirm("Deseja reativar esta assinatura mantendo os créditos e a validade atuais?")) return;
        button.disabled = true;
        const updated = await db.from("lacorte_customer_plans").update({status:"active",updated_at:new Date().toISOString()}).eq("id",subscription.id).eq("status","suspended");
        if(updated.error) { button.disabled = false; return alert("Erro ao reativar: "+updated.error.message); }
        alert("Assinatura reativada. Os créditos e a validade foram mantidos.");
        if(target.isConnected) renderAdminPlans(embedded);
      });
    });
    target.querySelector("#new-plan-form").addEventListener("submit", async function(e){
      e.preventDefault();
      const form = e.currentTarget, fd = new FormData(form), name = String(fd.get("name") || "").trim(), price = Number(fd.get("monthly_price"));
      if(!name || !Number.isFinite(price) || price < 0) return alert("Confira o nome e o valor mensal.");
      const benefits = String(fd.get("benefits") || "").split("\n").map(x=>x.trim()).filter(Boolean);
      const saved = await db.from("lacorte_plans").insert({name,description:String(fd.get("description") || "").trim(),monthly_price:price,benefits,active:true});
      if(saved.error) return alert("Erro ao cadastrar: " + saved.error.message);
      alert("Plano cadastrado."); if(target.isConnected) renderAdminPlans(embedded);
    });
    target.querySelectorAll("[data-edit-plan]").forEach(function(button){
      button.addEventListener("click",function(){
        const card=button.closest(".lc-plan-item");
        const form=card && card.querySelector("[data-plan-form]");
        if(!form) return;
        form.hidden=!form.hidden;
        button.textContent=form.hidden?"EDITAR":"FECHAR";
      });
    });
    target.querySelectorAll("[data-retire-plan]").forEach(function(button){
      button.addEventListener("click",async function(){
        if(!confirm("Retirar este plano das novas vendas? Assinaturas existentes serão preservadas.")) return;
        button.disabled=true;
        const result=await db.from("lacorte_plans").update({active:false,updated_at:new Date().toISOString()}).eq("id",button.dataset.retirePlan);
        if(result.error){button.disabled=false;return alert("Erro ao retirar plano: "+result.error.message);}
        alert("Plano retirado das novas vendas.");
        if(target.isConnected) renderAdminPlans(embedded);
      });
    });
    target.querySelectorAll("[data-plan-form]").forEach(function(form){
      form.addEventListener("submit", async function(e){
        e.preventDefault();
        const fd = new FormData(form), name = String(fd.get("name") || "").trim(), price = Number(fd.get("monthly_price"));
        if(!name || !Number.isFinite(price) || price < 0) return alert("Confira o nome e o valor mensal.");
        const benefits = String(fd.get("benefits") || "").split("\n").map(x=>x.trim()).filter(Boolean);
        const saved = await db.from("lacorte_plans").update({name,description:String(fd.get("description") || "").trim(),monthly_price:price,benefits,active:fd.get("active") === "on",updated_at:new Date().toISOString()}).eq("id",form.dataset.planForm);
        if(saved.error) return alert("Erro ao salvar plano: " + saved.error.message);
        alert("Plano atualizado."); if(target.isConnected) renderAdminPlans(embedded);
      });
    });
  } catch(error) {
    if(!isCurrent()) return;
    target.innerHTML = '<p class="muted">Erro ao carregar planos e assinaturas: ' + safe(error.message) + '</p>';
  }
}

function planIncludedCuts(plan){
  const benefits = Array.isArray(plan && plan.benefits) ? plan.benefits.join(" ") : "";
  const match = benefits.match(/(?:^|\D)(\d{1,3})\s+cortes?\b/i);
  if(!match) return null;
  const count = Number(match[1]);
  return Number.isInteger(count) && count > 0 ? count : null;
}
function slugId(value){
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g,"")
    .toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,45);
}


function lcAdminIcon(name){
  const paths={
    overview:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    history:'<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
    management:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a8 8 0 0 0 0-6l1.4-1.1-1.4-2.4-1.7.6a8 8 0 0 0-5.7-1.5L11.7 3H9l-.3 1.8a8 8 0 0 0-1.7 1l-1.7-.6-1.4 2.4L5.3 9a8 8 0 0 0 0 6l-1.4 1.1 1.4 2.4 1.7-.6a8 8 0 0 0 5.7 1.5l.3 1.8h2.7l.3-1.8a8 8 0 0 0 1.7-1l1.7.6 1.4-2.4z"/>',
    clients:'<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M20 8v6M23 11h-6"/>',
    products:'<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 5v9l9 5 9-5V8M12 13v9M7.5 5.5l9 5"/>',
    expenses:'<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18m-13 5h3"/>',
    services:'<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="m20 4-12 12m0-8 12 12"/>',
    reports:'<path d="M3 3v18h18"/><path d="m7 14 4-4 4 3 6-7"/>',
    search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
    calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',
    plus:'<path d="M12 5v14M5 12h14"/>',
    logout:'<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
    support:'<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
    settings:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a8 8 0 0 0 0-6l1.4-1.1-1.4-2.4-1.7.6a8 8 0 0 0-5.7-1.5L11.7 3H9l-.3 1.8a8 8 0 0 0-1.7 1l-1.7-.6-1.4 2.4L5.3 9a8 8 0 0 0 0 6l-1.4 1.1 1.4 2.4 1.7-.6a8 8 0 0 0 5.7 1.5l.3 1.8h2.7l.3-1.8a8 8 0 0 0 1.7-1l1.7.6 1.4-2.4z"/>'
  };
  return '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(paths[name]||paths.overview)+'</svg>';
}









function adminDisplayKey(){
  return "lacorte-admin-display:"+(state.user?.id || state.barberId);
}

function loadAdminDisplaySettings(){
  try{
    return JSON.parse(localStorage.getItem(adminDisplayKey())) || {};
  }catch(_){
    return {};
  }
}

function renderAdminDisplaySettings(){
  if(state.role !== "admin") return;
  const settings = loadAdminDisplaySettings();
  const workspace = openAdminSection(null, "settings", "Configurações",
    "Altere as preferências e os dados da barbearia em um só lugar.",
    "As preferências da tela são salvas neste navegador.");
  const sections = {
    "Visão do Totem": renderAdminTotemVisual
  };
  workspace.innerHTML = `<nav class="manage-tabs lc-settings-nav" aria-label="Seções de configurações">
    ${Object.keys(sections).map((label, index) => `<button type="button" class="manage-tab${index === 0 ? " active" : ""}" aria-pressed="${index === 0}">${label}</button>`).join("")}
  </nav><div data-settings-section></div>
  <div data-display-preferences><form class="summary lc-admin-display-settings" id="lc-admin-display-settings">
    <h3>Preferências da tela</h3><p class="muted">As preferências são salvas neste navegador.</p>
    <p class="muted">Toque na foto para ajustar o zoom e a posição.</p>
    <button type="button" class="lc-avatar-edit" data-avatar-preview aria-expanded="false" aria-controls="lc-avatar-crop" aria-label="Ajustar enquadramento da foto"></button>
    <fieldset id="lc-avatar-crop" data-avatar-crop hidden>
      <legend>Enquadramento da foto</legend>
      <label>Zoom<input name="zoom" type="range" min="1" max="3" step=".05" value="1"></label>
      <label>Posição horizontal<input name="cropX" type="range" min="0" max="100" value="50"></label>
      <label>Posição vertical<input name="cropY" type="range" min="0" max="100" value="50"></label>
      <button class="btn btn-secondary" type="button" data-reset-crop>Centralizar foto</button>
    </fieldset>
    <label>Foto do perfil<input name="photo" type="file" accept="image/jpeg,image/png,image/webp"></label>
    <button class="btn btn-secondary" data-remove-avatar type="button">Usar avatar B1</button>
    <label>Nome de exibição<input name="displayName" maxlength="80" autocomplete="name"></label>
    <label>Período inicial do gráfico<select name="period"><option value="today">Dia</option><option value="week">Semana</option><option value="fortnight">Quinzena</option><option value="month">Mês</option></select></label>
    <label>Espaçamento do painel<select name="density"><option value="standard">Padrão</option><option value="compact">Compacto</option></select></label>
    <button class="btn btn-primary" type="submit">Salvar configurações</button>
    <p class="muted" role="status"></p>
  </form></div>`;
  const preferences = workspace.querySelector("[data-display-preferences]");
  const form = preferences.querySelector("#lc-admin-display-settings");
  const section = workspace.querySelector("[data-settings-section]");
  const buttons = workspace.querySelectorAll(".lc-settings-nav button");
  buttons.forEach(button => button.addEventListener("click", function(){
    if(button.classList.contains("active")) return;
    buttons.forEach(item => {
      item.classList.toggle("active", item === button);
      item.setAttribute("aria-pressed", String(item === button));
    });
    const render = sections[button.textContent];
    preferences.hidden = Boolean(render);
    section.replaceChildren();
    if(render){
      const target = document.createElement("div");
      target.className = "lc-admin-module";
      section.append(target);
      render(target);
    }
  }));
  const {period,density} = form.elements;
  const status = form.querySelector("[role=status]");
  const photoEditor = bindProfilePhotoEditor(form,settings);
  form.elements.displayName.value = adminOwnerName();
  period.value = settings.period || "month";
  density.value = settings.density || "standard";
  form.addEventListener("submit",function(event){
    event.preventDefault();
    if(photoEditor.busy) return;
    try{
      localStorage.setItem(adminDisplayKey(),JSON.stringify({displayName:form.elements.displayName.value.trim(),photo:photoEditor.photo,crop:photoEditor.crop,period:period.value,density:density.value}));
      adminOverviewPeriod = period.value;
      document.body.classList.toggle("admin-display-compact",density.value === "compact");
      const avatar = content.querySelector(".lc-admin-user .lc-admin-avatar");
      if(avatar) avatar.outerHTML = profileAvatar(photoEditor.photo,photoEditor.crop);
      const ownerLabel=content.querySelector(".lc-admin-user strong");if(ownerLabel)ownerLabel.textContent=adminOwnerName();
      const mobileAvatar=content.querySelector(".lc-admin-mobile-profile .lc-admin-avatar");if(mobileAvatar) mobileAvatar.outerHTML=profileAvatar(photoEditor.photo,photoEditor.crop);
      status.textContent = "Configurações salvas.";
    }catch(_){
      status.textContent = "Não foi possível salvar neste navegador.";
    }
  });
}



let adminOverviewPeriod;
let adminOverviewCustomRange;
let adminOverviewBarber = "all";





function openAdminQueueResolutionDialog(queueId, eligibleBarbers, target, refresh){
  const options=(eligibleBarbers||[]).filter(barber=>barber&&barber.id&&barber.name);
  if(!options.length) return;
  const overlay=document.createElement("div");
  overlay.className="payment-dialog-backdrop";
  overlay.innerHTML='<section class="payment-dialog" role="dialog" aria-modal="true" aria-labelledby="queue-resolution-title">'+
    '<h3 id="queue-resolution-title">REVISAR PREFERÊNCIA DO CLIENTE</h3>'+
    '<p>Todos os profissionais ativos já pularam esta senha. Só reabra a preferência para um deles se o cliente confirmar pessoalmente que aceita o atendimento.</p>'+
    '<label for="queue-resolution-barber">Profissional escolhido</label>'+
    '<select id="queue-resolution-barber">'+options.map(barber=>'<option value="'+safe(barber.id)+'">'+safe(barber.name)+'</option>').join("")+'</select>'+
    '<label class="queue-resolution-confirm"><input id="queue-resolution-customer-confirmed" type="checkbox"> O cliente confirmou que aceita ser atendido por este profissional.</label>'+
    '<div class="actions"><button type="button" class="btn btn-secondary" data-close>VOLTAR</button><button type="button" class="btn btn-primary" data-confirm disabled>REGISTRAR CONFIRMAÇÃO</button></div>'+
    '<p class="muted" id="queue-resolution-error" role="alert"></p></section>';
  target.append(overlay);
  const select=overlay.querySelector("#queue-resolution-barber");
  const checkbox=overlay.querySelector("#queue-resolution-customer-confirmed");
  const confirmButton=overlay.querySelector("[data-confirm]");
  const closeButton=overlay.querySelector("[data-close]");
  const error=overlay.querySelector("#queue-resolution-error");
  checkbox.addEventListener("change",()=>{confirmButton.disabled=!checkbox.checked;});
  closeButton.addEventListener("click",()=>overlay.remove());
  overlay.addEventListener("click",event=>{if(event.target===overlay) overlay.remove();});
  confirmButton.addEventListener("click",async function(){
    if(!checkbox.checked||!select.value) return;
    this.disabled=true;
    closeButton.disabled=true;
    select.disabled=true;
    checkbox.disabled=true;
    error.textContent="Registrando confirmação...";
    let result;
    try{
      result=await db.rpc("lacorte_admin_resolve_queue_decline",{
        p_queue_id:queueId,
        p_barber_id:select.value,
        p_customer_confirmed:true
      });
    }catch(requestError){
      result={error:requestError};
    }
    if(result.error){
      this.disabled=!checkbox.checked;
      closeButton.disabled=false;
      select.disabled=false;
      checkbox.disabled=false;
      error.textContent="Não foi possível registrar a confirmação: "+result.error.message;
      return;
    }
    overlay.remove();
    refresh();
  });
}


async function renderAdminQueue(target){
  if(state.role !== "admin") return;
  const embedded = Boolean(target);
  target = openAdminSection(target, "fila", "Fila", "Fila compartilhada da barbearia.",
    "Acompanhe e gerencie os atendimentos em andamento.");
  target.dataset.adminQueue = "";
  const isCurrent = showAdminLoading(target, "Carregando fila...");
  const refresh = () => { if(target.isConnected) renderAdminQueue(embedded ? target : undefined); };
  try{
    const queueRows = await loadQueueRows();
    if(!isCurrent()) return;
    const activeBarbers = Array.isArray(barbers) ? barbers.filter(barber=>barber&&barber.id&&barber.name) : [];
    const visible = queueRows.filter(row => ["waiting","in_progress"].includes(row.status));
    const queueHtml=visible.length?visible.map(function(row){
      const customer=row.customer||{};
      const name=((customer.first_name||"")+" "+(customer.last_name||"")).trim()||"Cliente";
      const service=(row.items||[]).map(i=>safe(i.service_name)).join(", ")||"Serviço não informado";
      const declinedIds=row.declinedBarberIds||[];
      const activeDeclinedBarbers=activeBarbers.filter(barber=>declinedIds.includes(String(barber.id)));
      const allActiveBarbersDeclined=activeBarbers.length>0&&activeDeclinedBarbers.length===activeBarbers.length;
      const needsAdminResolution=row.status==="waiting"&&!row.barber_id&&allActiveBarbersDeclined;
      const declinedBy=activeDeclinedBarbers.length
        ? '<small class="muted lc-queue-declines">Já pulada por '+activeDeclinedBarbers.length+' profissional(is): '+safe(activeDeclinedBarbers.map(barber=>barber.name).join(", "))+'</small>'
        : '';
      const resolutionNotice=needsAdminResolution
        ? '<small class="lc-queue-resolution-alert">Todos os profissionais ativos já pularam esta senha. Confirme a preferência com o cliente.</small>'
        : '';
      const resolvedNames=row.resolvedBarberNames||[];
      const resolvedBy=resolvedNames.length
        ? '<small class="muted lc-queue-resolved">Preferência reaberta após confirmação: '+safe(resolvedNames.join(", "))+'</small>'
        : '';
      const resolutionAction=needsAdminResolution
        ? '<button type="button" class="is-secondary" data-resolve-declines="'+safe(row.id)+'">Revisar preferência</button>'
        : '';
      const isProgress=row.status==="in_progress";
      const canStart=row.status==="waiting"&&!row.barber_id&&!needsAdminResolution;
      const canFinish=isProgress&&Boolean(row.barber_id);
      const action=canStart
        ? '<button type="button" class="is-primary" data-start="'+safe(row.id)+'">Iniciar</button>'
        : canFinish
          ? '<button type="button" class="is-primary" data-finish="'+safe(row.id)+'">Finalizar</button>'
          : isProgress ? '<span class="lc-queue-assigned">Em atendimento</span>' : '';
      return '<article class="lc-queue-row"><div class="lc-queue-ticket">#'+safe(queueTicketNumber(row))+'</div>'+
        '<div class="lc-queue-details"><strong>'+safe(queuePersonLabel(row,name))+'</strong><span>'+service+(isProgress?" • "+safe(activeBarbers.find(barber=>String(barber.id)===String(row.barber_id))?.name||"Barbeiro responsável"):"")+'</span>'+declinedBy+resolutionNotice+resolvedBy+'</div>'+
        '<div class="lc-queue-actions"><strong class="lc-queue-value">'+money(Number(row.total_amount||0))+'</strong>'+action+resolutionAction+
        (row.status==='waiting' ? '<button type="button" class="is-secondary" data-absent="'+safe(row.id)+'">Retirar da fila</button>' : '')+
        (row.status==="in_progress" ? '<button type="button" class="is-secondary" data-cancel="'+safe(row.id)+'">Cancelar atendimento</button>' : '')+
        '</div></article>';
    }).join(""):'<div class="lc-empty-queue">Nenhum cliente aguardando ou em atendimento agora.</div>';
    const historyLink = embedded ? "" :
      '<button type="button" class="lc-view-all" data-admin-view="history">Abrir histórico completo <span>→</span></button>';
    target.innerHTML = '<section class="lc-admin-middle lc-admin-queue-only"><article class="lc-admin-card lc-queue-card"><div class="lc-card-heading"><div><h3>Aguardando e em atendimento</h3><p>Senha, nome, serviços e valor.</p></div><button type="button" class="lc-text-action" data-refresh-admin>Atualizar fila</button></div><div class="lc-queue-list">'+queueHtml+'</div>' + historyLink + '</article></section>';
    if(!embedded) bindAdminNavigation();
    const addWalkIn=document.createElement('button');
    addWalkIn.type='button';addWalkIn.className='btn btn-primary';addWalkIn.textContent='+ Adicionar cliente avulso';
    target.querySelector('.lc-queue-list').before(addWalkIn);
    addWalkIn.onclick=()=>openWalkInDialog(refresh);
    void appendUpcomingBookingNotice(target);
    target.querySelector("[data-refresh-admin]").addEventListener("click",refresh);
    target.querySelectorAll("[data-start]").forEach(button => {
      button.addEventListener("click",()=>openQueueCallDialog(button.dataset.start, target, refresh));
    });
    target.querySelectorAll("[data-resolve-declines]").forEach(button=>{
      const row=visible.find(item=>String(item.id)===button.dataset.resolveDeclines);
      const eligible=activeBarbers.filter(barber=>(row?.declinedBarberIds||[]).includes(String(barber.id)));
      button.addEventListener("click",()=>openAdminQueueResolutionDialog(button.dataset.resolveDeclines,eligible,target,refresh));
    });
    target.querySelectorAll("[data-finish]").forEach(button => {
      button.addEventListener("click",()=>openPaymentMethodDialog(button.dataset.finish, target, refresh));
    });
    target.querySelectorAll("[data-absent]").forEach(button=>button.addEventListener("click",()=>openMarkCustomerAbsentDialog(button.dataset.absent,refresh)));
    target.querySelectorAll("[data-cancel]").forEach(button=>button.addEventListener("click",()=>openCancelAppointmentDialog(button.dataset.cancel,refresh)));
  }catch(error){
    if(!isCurrent()) return;
    target.innerHTML = '<section class="summary"><p class="muted">'+safe(error.message)+
      '</p><button type="button" class="btn btn-secondary">Tentar novamente</button></section>';
    target.querySelector("button").addEventListener("click",refresh);
  }
}











async function renderAdminTotemVisual(target){
  if(state.role !== "admin") return;
  target = openAdminSection(target, "visual", "Visual do totem",
    "Troque a imagem de fundo e confira a prévia antes de salvar.",
    "As alterações ficam disponíveis para o totem após recarregar a página.");
  target.innerHTML = `<form class="summary" id="totem-visual-form">
    <label for="totem-background-file">Imagem de fundo (JPG, PNG ou WebP)</label>
    <input id="totem-background-file" type="file" accept="image/jpeg,image/png,image/webp" required>
    <img id="totem-background-preview" alt="Prévia da imagem de fundo" style="display:block;width:min(100%,720px);aspect-ratio:16/9;object-fit:cover" src="assets/totem-cena.svg">
    <p id="totem-visual-status" role="status" class="muted"></p>
    <button class="btn btn-primary" type="submit" disabled>Salvar fundo</button>
  </form>`;
  target.append(makeAdminPromotionsEditor());
  const form = target.querySelector("#totem-visual-form");
  const input = form.querySelector("input");
  const preview = form.querySelector("img");
  const status = form.querySelector("[role=status]");
  const save = form.querySelector("button");
  let pending = "";
  let saved = "assets/totem-cena.svg";

  void loadTotemBackground().then(function(image){
    if(image) saved = image;
    if(!input.files.length) preview.src = saved;
  }).catch(function(){
    if(!input.files.length) status.textContent = "Não foi possível carregar o fundo salvo.";
  });

  input.addEventListener("change", async function(){
    const file = input.files[0];
    pending = "";
    save.disabled = true;
    preview.src = saved;
    status.textContent = "";
    if(!file) return;
    try{
      const image = await prepareTotemImage(file);
      if(input.files[0] !== file) return;
      pending = image;
      preview.src = image;
      save.disabled = false;
    }catch(error){
      if(input.files[0] === file) status.textContent = error.message || "Não foi possível abrir essa imagem.";
    }
  });

  form.addEventListener("submit", async function(event){
    event.preventDefault();
    if(!pending || save.disabled) return;
    save.disabled = true;
    input.disabled = true;
    status.textContent = "Salvando...";
    try{
      const { error } = await db.from("lacorte_totem_visual")
        .upsert({ id: 1, background_image: pending });
      if(error) throw error;
      saved = pending;
      pending = "";
      input.value = "";
      status.textContent = "Fundo salvo. Recarregue a tela do totem para ver a mudança.";
    }catch(error){
      status.textContent = "Não foi possível salvar o fundo. Confira a sessão e tente novamente.";
    }finally{
      input.disabled = false;
      save.disabled = !pending;
    }
  });
}

function makeAdminPromotionsEditor(){
  const form = document.createElement("form");
  form.className = "summary";
  form.innerHTML = `<h3>Promoções na tela de serviços</h3>
    <label>Escolher anúncio <select name="promotion"><option value="">Novo anúncio</option></select></label>
    <label>Texto curto <input name="message" maxlength="140"></label>
    <label>Imagem <input name="image" type="file" accept="image/jpeg,image/png,image/webp"></label>
    <img alt="Prévia do anúncio" hidden style="max-width:100%;max-height:140px;object-fit:contain">
    <label class="admin-check totem-promotion-check"><input name="active" type="checkbox"> Mostrar no totem</label>
    <p role="status" class="muted"></p>
    <button class="btn btn-primary" type="submit">Salvar anúncio</button>
    <button class="btn btn-secondary" type="button" data-clear-image hidden>Remover imagem</button>
    <button class="btn btn-secondary" type="button" data-delete-promotion hidden>Excluir anúncio</button>`;
  const { promotion, message, image, active } = form.elements;
  const preview = form.querySelector("img");
  const status = form.querySelector("[role=status]");
  const clearImage = form.querySelector("[data-clear-image]");
  const remove = form.querySelector("[data-delete-promotion]");
  let rows = [];
  let pendingImage = null;
  let loadVersion = 0;

  function showImage(value){
    pendingImage = value;
    preview.hidden = clearImage.hidden = !value;
    if(value) preview.src = value;
    else preview.removeAttribute("src");
  }

  function selectRow(){
    loadVersion++;
    const row = rows.find(item => String(item.id) === promotion.value);
    message.value = row?.message || "";
    active.checked = row?.active || false;
    image.value = "";
    remove.hidden = !row;
    showImage(row?.image || null);
  }

  async function refreshRows(id){
    rows = await loadTotemPromotions();
    promotion.replaceChildren(new Option("Novo anúncio", ""));
    for(const row of rows){
      promotion.add(new Option(row.message || "Anúncio com imagem", row.id));
    }
    promotion.value = id == null ? "" : String(id);
    selectRow();
  }

  void refreshRows().catch(function(){ status.textContent = "Não foi possível carregar os anúncios."; });
  promotion.addEventListener("change", selectRow);
  clearImage.addEventListener("click", function(){
    loadVersion++;
    image.value = "";
    showImage(null);
  });
  image.addEventListener("change", async function(){
    const version = ++loadVersion;
    const file = image.files[0];
    if(!file) return;
    try{
      const value = await prepareTotemImage(file);
      if(version === loadVersion){ showImage(value); status.textContent = ""; }
    }catch(error){
      if(version === loadVersion){ image.value = ""; status.textContent = error.message; }
    }
  });

  async function savePromotion(deleting){
    const id = Number(promotion.value);
    const values = { message: message.value.trim(), image: pendingImage, active: active.checked };
    if(!deleting && !values.message && !values.image){
      status.textContent = "Adicione um texto ou uma imagem.";
      return;
    }
    const buttons = Array.from(form.querySelectorAll("button"));
    const fields = [promotion, message, image, active, ...buttons];
    fields.forEach(field => field.disabled = true);
    status.textContent = "Salvando...";
    try{
      const table = db.from("lacorte_totem_promotions");
      const result = deleting ? await table.delete().eq("id", id).select("id").single() :
        await (id ? table.update(values).eq("id", id) : table.insert(values)).select("id").single();
      if(result.error) throw result.error;
      await refreshRows(deleting ? null : result.data.id);
      status.textContent = deleting ? "Anúncio excluído." : "Anúncio salvo. Recarregue o totem para ver a mudança.";
    }catch(error){
      status.textContent = "Não foi possível salvar a alteração. Tente novamente.";
    }finally{
      fields.forEach(field => field.disabled = false);
    }
  }

  form.addEventListener("submit", function(event){
    event.preventDefault();
    void savePromotion(false);
  });
  remove.addEventListener("click", function(){
    if(confirm("Excluir este anúncio?")) void savePromotion(true);
  });
  return form;
}


async function renderAdminTvCommercial(target){
  if(state.role!=="admin") return;
  if(!document.getElementById("lc-tv-console-style")){
    const style=document.createElement("style");style.id="lc-tv-console-style";
    style.textContent=\`
      .lc-tv-console{display:grid;gap:18px;color:#f7f7f7}
      .lc-tv-hero{position:relative;overflow:hidden;padding:24px;border:1px solid #57351f;border-radius:20px;background:radial-gradient(ellipse at 90% 0%,#51270f 0,transparent 45%),linear-gradient(125deg,#171310,#0d0d0d 70%);box-shadow:0 14px 38px #0005}
      .lc-tv-hero:after{content:"";position:absolute;right:28px;top:18px;width:110px;height:110px;border:1px solid #ff812833;border-radius:50%;box-shadow:0 0 0 18px #ff81280b,0 0 0 38px #ff812806;pointer-events:none}
      .lc-tv-kicker{color:#ff9a54;font-size:11px;font-weight:900;letter-spacing:.22em;text-transform:uppercase}
      .lc-tv-hero h2{font-size:clamp(22px,3vw,32px);margin:8px 0 6px;letter-spacing:-.03em}
      .lc-tv-hero p{margin:0;color:#b8b0aa;max-width:680px;line-height:1.55}
      .lc-tv-tabs{display:flex;gap:8px;padding:6px;border:1px solid #303030;border-radius:14px;background:#101010;width:max-content;max-width:100%}
      .lc-tv-tabs button{border:0;border-radius:10px;background:transparent;color:#aaa;padding:11px 17px;font-weight:900;letter-spacing:.04em;cursor:pointer}
      .lc-tv-tabs button.active{background:linear-gradient(120deg,#ff9b4d,#f26c1b);color:#1b1009;box-shadow:0 4px 14px #ff812833}
      .lc-tv-panel{display:grid;gap:14px;padding:20px;border:1px solid #303030;border-radius:18px;background:linear-gradient(145deg,#151515,#0d0d0d)}
      .lc-tv-panel h3{margin:0;font-size:18px}
      .lc-tv-help{margin:-6px 0 2px;color:#aaa;font-size:13px;line-height:1.5}
      .lc-tv-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
      .lc-tv-console label{display:grid;gap:7px;color:#cfcfcf;font-size:13px;font-weight:700}
      .lc-tv-console input:not([type=checkbox]):not([type=file]),.lc-tv-console select{width:100%;min-height:44px;padding:10px 12px;border:1px solid #414141;border-radius:10px;background:#090909;color:#fff}
      .lc-tv-console input[type=file]{width:100%;padding:12px;border:1px dashed #5a493e;border-radius:10px;background:#0a0a0a;color:#ccc}
      .lc-tv-check{display:flex!important;align-items:center;gap:9px!important}
      .lc-tv-check input{accent-color:#ff8128;width:18px;height:18px}
      .lc-tv-preview{min-height:150px;max-height:260px;display:grid;place-items:center;overflow:hidden;border:1px dashed #51402f;border-radius:13px;background:radial-gradient(ellipse,#21160f,#090909);color:#999;padding:10px}
      .lc-tv-preview img,.lc-tv-preview video{max-width:100%;max-height:235px;object-fit:contain}
      .lc-tv-actions{display:flex;gap:9px;flex-wrap:wrap}
      .lc-tv-actions button,.lc-tv-row-actions button{border:1px solid #484848;border-radius:9px;background:#202020;color:#eee;padding:10px 13px;font-weight:800;cursor:pointer}
      .lc-tv-actions .primary{border-color:#ff9b4d;background:linear-gradient(120deg,#ff9b4d,#f26c1b);color:#1b1009}
      .lc-tv-actions button:disabled,.lc-tv-row-actions button:disabled{opacity:.4;cursor:not-allowed}
      .lc-tv-list{display:grid;gap:9px}
      .lc-tv-item{display:grid;grid-template-columns:112px minmax(0,1fr) auto;gap:13px;align-items:center;padding:10px;border:1px solid #303030;border-radius:13px;background:#111}
      .lc-tv-thumb{height:76px;overflow:hidden;border-radius:9px;background:#080808;display:grid;place-items:center;color:#ff9a54;font-size:24px}
      .lc-tv-thumb img,.lc-tv-thumb video{width:100%;height:100%;object-fit:cover}
      .lc-tv-item-info{min-width:0;display:grid;gap:5px}.lc-tv-item-info strong{overflow-wrap:anywhere}.lc-tv-item-info small{color:#999;letter-spacing:.06em}
      .lc-tv-row-actions{display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end}
      .lc-tv-row-actions button{padding:8px 10px;font-size:12px}.lc-tv-row-actions .danger{color:#ff9b79;border-color:#70412e}
      .lc-tv-player-card{display:grid;grid-template-columns:1fr auto;gap:16px;align-items:center;padding:16px;border:1px solid #57351f;border-radius:15px;background:linear-gradient(110deg,#24160e,#121212)}
      .lc-tv-player-now{display:grid;gap:5px;min-width:0}.lc-tv-player-now strong{font-size:16px;overflow-wrap:anywhere}.lc-tv-player-now span{color:#aaa;font-size:12px}
      .lc-tv-remote{display:flex;align-items:center;gap:7px;flex-wrap:wrap}.lc-tv-remote button{width:43px;height:43px;border:1px solid #60412b;border-radius:50%;background:#2b1b10;color:#ffb176;font-size:17px;cursor:pointer}.lc-tv-remote button.main{background:#ff8128;color:#17100b;border-color:#ff9d55;width:52px;height:52px;font-weight:1000}
      .lc-tv-volume{display:flex;align-items:center;gap:12px;max-width:340px}.lc-tv-volume input{accent-color:#ff8128;flex:1}
      .lc-tv-status{min-height:18px;color:#ffad72;font-size:13px}
      @media(max-width:720px){.lc-tv-form-grid{grid-template-columns:1fr}.lc-tv-item{grid-template-columns:76px minmax(0,1fr)}.lc-tv-thumb{height:62px}.lc-tv-row-actions{grid-column:1/-1;justify-content:flex-start}.lc-tv-player-card{grid-template-columns:1fr}.lc-tv-hero{padding:18px}.lc-tv-panel{padding:14px}}
    \`;
    document.head.append(style);
  }
  target=openAdminSection(target,"tv-commercial","Painel da TV","Controle a vitrine e a música ambiente em um só lugar.");
  const isCurrent=showAdminLoading(target,"Preparando o painel da TV...");
  const bucketMedia="lacorte-tv-media",bucketMusic="lacorte-tv-music";
  const mediaUrl=path=>db.storage.from(bucketMedia).getPublicUrl(path).data.publicUrl;
  const musicUrl=path=>db.storage.from(bucketMusic).getPublicUrl(path).data.publicUrl;
  let mediaRows=[],musicRows=[],editingMedia=null,activeTab="media";
  const esc=value=>safe(value);
  function mediaMarkup(row){
    const url=mediaUrl(row.storage_path);
    return row.media_type==="video"?'<video src="'+esc(url)+'" muted playsinline preload="metadata"></video>':'<img src="'+esc(url)+'" alt="'+esc(row.title)+'">';
  }
  function render(){
    if(!target.isConnected)return;
    target.innerHTML='<section class="summary lc-tv-console">'+
      '<div class="lc-tv-hero"><div class="lc-tv-kicker">LaCorte • transmissão ao vivo</div><h2>Central de entretenimento</h2><p>Organize o que aparece na televisão e controle a música ambiente pelo celular. As alterações são sincronizadas com a TV automaticamente.</p></div>'+
      '<div class="lc-tv-tabs"><button type="button" data-tv-tab="media" class="'+(activeTab==="media"?"active":"")+'">▧  Vitrine comercial</button><button type="button" data-tv-tab="music" class="'+(activeTab==="music"?"active":"")+'">♫  Música ambiente</button></div>'+
      (activeTab==="media"?
       '<section class="lc-tv-panel"><h3>'+(editingMedia?"Editar material da vitrine":"Adicionar à vitrine")+'</h3><p class="lc-tv-help">Imagens e vídeos são exibidos automaticamente na área comercial da TV. Você pode alterar, pausar, excluir e ordenar os materiais.</p>'+
       '<form data-tv-media-form><label>Título do anúncio<input name="title" maxlength="120" required placeholder="Ex.: Pomadas LaCorte"></label><label>Imagem ou vídeo<input name="file" type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm"></label><div class="lc-tv-preview" data-tv-preview>Prévia do conteúdo</div>'+
       '<div class="lc-tv-form-grid"><label>Duração da imagem (segundos)<input name="duration" type="number" min="4" max="60" value="8" required></label><label>Ordem de exibição<input name="order" type="number" min="0" max="9999" value="0"></label></div><label class="lc-tv-check"><input name="active" type="checkbox" checked> Publicar na televisão</label><div class="lc-tv-status" role="status" data-tv-status></div><div class="lc-tv-actions"><button class="primary" type="submit">'+(editingMedia?"Salvar alterações":"Publicar na TV")+'</button><button type="button" data-tv-cancel '+(editingMedia?"":"hidden")+'>Cancelar edição</button></div></form>'+
       '<div><h3>Conteúdos publicados <small style="color:#999;font-size:12px">('+mediaRows.length+')</small></h3></div><div class="lc-tv-list" data-tv-media-list></div></section>'
       :
       '<section class="lc-tv-panel"><h3>Controle da música na televisão</h3><p class="lc-tv-help">Envie suas faixas de áudio uma vez. A TV toca a playlist sem sair da tela da fila; os controles abaixo funcionam pelo celular e sincronizam em tempo real.</p>'+
       '<div class="lc-tv-player-card"><div class="lc-tv-player-now"><span>COMANDO REMOTO • LA CORTE</span><strong data-tv-now>Playlist pronta para tocar</strong><span data-tv-track-count>'+musicRows.filter(x=>x.active).length+' faixas ativas</span></div><div class="lc-tv-remote"><button type="button" data-music-command="previous" aria-label="Faixa anterior">|◀</button><button type="button" class="main" data-music-command="play" aria-label="Tocar">▶</button><button type="button" data-music-command="pause" aria-label="Pausar">Ⅱ</button><button type="button" data-music-command="next" aria-label="Próxima faixa">▶|</button></div></div>'+
       '<label class="lc-tv-volume">Volume da TV <input type="range" min="0" max="100" value="65" data-tv-volume><strong data-tv-volume-label>65%</strong></label>'+
       '<form data-tv-music-form><label>Adicionar músicas à playlist<input name="files" type="file" multiple accept="audio/mpeg,audio/mp4,audio/aac,audio/ogg,audio/wav,audio/x-wav,audio/flac"></label><p class="lc-tv-help">MP3, M4A, AAC, OGG, WAV ou FLAC • Até 50 MB por faixa.</p><div class="lc-tv-status" role="status" data-music-status></div><div class="lc-tv-actions"><button class="primary" type="submit">Enviar músicas</button></div></form>'+
       '<div><h3>Playlist da LaCorte <small style="color:#999;font-size:12px">('+musicRows.length+' faixas)</small></h3></div><div class="lc-tv-list" data-tv-music-list></div></section>'
      )+'</section>';
    target.querySelectorAll("[data-tv-tab]").forEach(b=>b.onclick=()=>{activeTab=b.dataset.tvTab;editingMedia=null;render();});
    if(activeTab==="media")bindMediaEditor();
    else bindMusicEditor();
  }
  function bindMediaEditor(){
    const form=target.querySelector("[data-tv-media-form]"),file=form.elements.file,preview=form.querySelector("[data-tv-preview]"),status=form.querySelector("[data-tv-status]"),cancel=form.querySelector("[data-tv-cancel]");
    function previewFile(f){if(!f){preview.textContent=editingMedia?"Arquivo atual mantido. Selecione outro para substituir.":"Prévia do conteúdo";return;}const url=URL.createObjectURL(f);preview.innerHTML=f.type.startsWith("video/")?'<video src="'+url+'" controls muted playsinline></video>':'<img src="'+url+'" alt="Prévia">';}
    if(editingMedia){form.elements.title.value=editingMedia.title;form.elements.duration.value=editingMedia.duration_seconds;form.elements.order.value=editingMedia.sort_order;form.elements.active.checked=editingMedia.active;preview.innerHTML=mediaMarkup(editingMedia);}
    file.onchange=()=>previewFile(file.files[0]);cancel.onclick=()=>{editingMedia=null;render();};
    form.onsubmit=async ev=>{
      ev.preventDefault();const picked=file.files[0],title=form.elements.title.value.trim();
      if(!title||(!editingMedia&&!picked)){status.textContent="Informe o título e escolha um arquivo.";return;}
      const allowed=["image/jpeg","image/png","image/webp","image/gif","video/mp4","video/webm"];
      if(picked&&(!allowed.includes(picked.type)||picked.size>200*1024*1024)){status.textContent="Formato inválido ou arquivo maior que 200 MB.";return;}
      const btn=form.querySelector('[type="submit"]');btn.disabled=true;status.textContent="Publicando...";
      let newPath=null;
      try{
        let path=editingMedia?.storage_path||"",type=editingMedia?.media_type||"image";
        if(picked){const ext=(picked.name.split(".").pop()||"bin").toLowerCase().replace(/[^a-z0-9]/g,"");newPath=Date.now()+"-"+Math.random().toString(36).slice(2,9)+"."+ext;const up=await db.storage.from(bucketMedia).upload(newPath,picked,{cacheControl:"3600",upsert:false,contentType:picked.type});if(up.error)throw up.error;path=newPath;type=picked.type.startsWith("video/")?"video":"image";}
        const payload={title,storage_path:path,media_type:type,duration_seconds:Number(form.elements.duration.value),sort_order:Number(form.elements.order.value),active:form.elements.active.checked};
        const result=editingMedia?await db.from("lacorte_tv_media").update(payload).eq("id",editingMedia.id):await db.from("lacorte_tv_media").insert(payload);
        if(result.error)throw result.error;if(newPath&&editingMedia?.storage_path)await db.storage.from(bucketMedia).remove([editingMedia.storage_path]);
        editingMedia=null;await loadMedia();render();
      }catch(e){if(newPath)await db.storage.from(bucketMedia).remove([newPath]);status.textContent="Falha ao publicar: "+(e.message||"verifique a conexão.");btn.disabled=false;}
    };
    const list=target.querySelector("[data-tv-media-list]");
    list.innerHTML=mediaRows.length?mediaRows.map((r,i)=>'<article class="lc-tv-item"><div class="lc-tv-thumb">'+mediaMarkup(r)+'</div><div class="lc-tv-item-info"><strong>'+esc(r.title)+'</strong><small>'+(r.media_type==="video"?"VÍDEO":"IMAGEM")+' • '+(r.active?"PUBLICADO":"PAUSADO")+' • Ordem '+r.sort_order+'</small></div><div class="lc-tv-row-actions"><button data-media-up="'+i+'" '+(!i?"disabled":"")+' type="button">↑</button><button data-media-down="'+i+'" '+(i===mediaRows.length-1?"disabled":"")+' type="button">↓</button><button data-media-edit="'+r.id+'" type="button">Editar</button><button data-media-toggle="'+r.id+'" type="button">'+(r.active?"Pausar":"Ativar")+'</button><button class="danger" data-media-delete="'+r.id+'" type="button">Excluir</button></div></article>').join(""):'<p class="muted">Nenhum conteúdo cadastrado ainda.</p>';
    list.querySelectorAll("[data-media-edit]").forEach(b=>b.onclick=()=>{editingMedia=mediaRows.find(x=>x.id===b.dataset.mediaEdit);render();});
    list.querySelectorAll("[data-media-toggle]").forEach(b=>b.onclick=async()=>{b.disabled=true;const r=mediaRows.find(x=>x.id===b.dataset.mediaToggle);const q=await db.from("lacorte_tv_media").update({active:!r.active}).eq("id",r.id);if(q.error)alert(q.error.message);await loadMedia();render();});
    list.querySelectorAll("[data-media-delete]").forEach(b=>b.onclick=async()=>{const r=mediaRows.find(x=>x.id===b.dataset.mediaDelete);if(!confirm('Excluir "'+r.title+'"?'))return;b.disabled=true;const q=await db.from("lacorte_tv_media").delete().eq("id",r.id);if(q.error){alert(q.error.message);b.disabled=false;return;}await db.storage.from(bucketMedia).remove([r.storage_path]);await loadMedia();render();});
    async function move(i,d){const arr=[...mediaRows];[arr[i],arr[i+d]]=[arr[i+d],arr[i]];for(let n=0;n<arr.length;n++){const q=await db.from("lacorte_tv_media").update({sort_order:n*10}).eq("id",arr[n].id);if(q.error){alert(q.error.message);return;}}await loadMedia();render();}
    list.querySelectorAll("[data-media-up]").forEach(b=>b.onclick=()=>move(Number(b.dataset.mediaUp),-1));
    list.querySelectorAll("[data-media-down]").forEach(b=>b.onclick=()=>move(Number(b.dataset.mediaDown),1));
  }
  async function sendMusicCommand(command,trackId,volume){
    const payload={id:1,command,track_id:trackId||null,volume:volume==null?0.65:volume,updated_at:new Date().toISOString()};
    const q=await db.from("lacorte_tv_music_control").upsert(payload,{onConflict:"id"});
    if(q.error)throw q.error;
  }
  function bindMusicEditor(){
    const form=target.querySelector("[data-tv-music-form]"),status=form.querySelector("[data-music-status]"),volume=target.querySelector("[data-tv-volume]");
    target.querySelectorAll("[data-music-command]").forEach(b=>b.onclick=async()=>{b.disabled=true;try{await sendMusicCommand(b.dataset.musicCommand,null,Number(volume.value)/100);status.textContent="Comando enviado para a televisão.";}catch(e){status.textContent="Não foi possível controlar a música: "+e.message;}finally{b.disabled=false;}});
    volume.oninput=()=>target.querySelector("[data-tv-volume-label]").textContent=volume.value+"%";
    volume.onchange=async()=>{try{await sendMusicCommand("volume",null,Number(volume.value)/100);status.textContent="Volume atualizado na TV.";}catch(e){status.textContent=e.message;}};
    form.onsubmit=async ev=>{
      ev.preventDefault();const files=Array.from(form.elements.files.files||[]);if(!files.length){status.textContent="Escolha pelo menos uma faixa.";return;}
      if(files.some(f=>f.size>50*1024*1024)){status.textContent="Cada faixa deve ter no máximo 50 MB.";return;}
      const btn=form.querySelector('[type="submit"]');btn.disabled=true;let added=0;
      try{
        for(const f of files){if(!f.type.startsWith("audio/"))throw new Error("Selecione apenas arquivos de áudio.");const ext=(f.name.split(".").pop()||"mp3").toLowerCase().replace(/[^a-z0-9]/g,"");const path=Date.now()+"-"+Math.random().toString(36).slice(2,9)+"."+ext;const up=await db.storage.from(bucketMusic).upload(path,f,{cacheControl:"3600",upsert:false,contentType:f.type});if(up.error)throw up.error;const ins=await db.from("lacorte_tv_music").insert({title:f.name.replace(/\.[^.]+$/,""),storage_path:path,sort_order:musicRows.length+added,active:true});if(ins.error){await db.storage.from(bucketMusic).remove([path]);throw ins.error;}added++;}
        status.textContent=added+" faixa(s) adicionada(s) à playlist.";form.reset();await loadMusic();render();
      }catch(e){status.textContent="Falha no envio: "+e.message;btn.disabled=false;}
    };
    const list=target.querySelector("[data-tv-music-list]");
    list.innerHTML=musicRows.length?musicRows.map((r,i)=>'<article class="lc-tv-item"><div class="lc-tv-thumb">♫</div><div class="lc-tv-item-info"><strong>'+esc(r.title)+'</strong><small>'+(r.active?"ATIVA NA PLAYLIST":"PAUSADA")+' • Faixa '+(i+1)+'</small></div><div class="lc-tv-row-actions"><button data-music-up="'+i+'" '+(!i?"disabled":"")+' type="button">↑</button><button data-music-down="'+i+'" '+(i===musicRows.length-1?"disabled":"")+' type="button">↓</button><button data-music-select="'+r.id+'" type="button">Tocar</button><button data-music-toggle="'+r.id+'" type="button">'+(r.active?"Pausar":"Ativar")+'</button><button class="danger" data-music-delete="'+r.id+'" type="button">Excluir</button></div></article>').join(""):'<p class="muted">Sua playlist ainda está vazia. Envie arquivos de áudio para começar.</p>';
    list.querySelectorAll("[data-music-select]").forEach(b=>b.onclick=async()=>{try{await sendMusicCommand("select",b.dataset.musicSelect,Number(volume.value)/100);status.textContent="Faixa enviada para reprodução na TV.";}catch(e){status.textContent=e.message;}});
    list.querySelectorAll("[data-music-toggle]").forEach(b=>b.onclick=async()=>{const r=musicRows.find(x=>x.id===b.dataset.musicToggle);const q=await db.from("lacorte_tv_music").update({active:!r.active}).eq("id",r.id);if(q.error)alert(q.error.message);await loadMusic();render();});
    list.querySelectorAll("[data-music-delete]").forEach(b=>b.onclick=async()=>{const r=musicRows.find(x=>x.id===b.dataset.musicDelete);if(!confirm('Excluir "'+r.title+'" da playlist?'))return;const q=await db.from("lacorte_tv_music").delete().eq("id",r.id);if(q.error){alert(q.error.message);return;}await db.storage.from(bucketMusic).remove([r.storage_path]);await loadMusic();render();});
    async function move(i,d){const arr=[...musicRows];[arr[i],arr[i+d]]=[arr[i+d],arr[i]];for(let n=0;n<arr.length;n++){const q=await db.from("lacorte_tv_music").update({sort_order:n*10}).eq("id",arr[n].id);if(q.error){alert(q.error.message);return;}}await loadMusic();render();}
    list.querySelectorAll("[data-music-up]").forEach(b=>b.onclick=()=>move(Number(b.dataset.musicUp),-1));
    list.querySelectorAll("[data-music-down]").forEach(b=>b.onclick=()=>move(Number(b.dataset.musicDown),1));
  }
  async function loadMedia(){const q=await db.from("lacorte_tv_media").select("id,title,storage_path,media_type,duration_seconds,sort_order,active,created_at").order("sort_order",{ascending:true}).order("created_at",{ascending:true});if(q.error)throw q.error;mediaRows=q.data||[];}
  async function loadMusic(){const q=await db.from("lacorte_tv_music").select("id,title,storage_path,sort_order,active,created_at").order("sort_order",{ascending:true}).order("created_at",{ascending:true});if(q.error)throw q.error;musicRows=q.data||[];}
  try{await Promise.all([loadMedia(),loadMusic()]);if(isCurrent())render();}catch(e){if(isCurrent())adminError(target,e,async()=>{await Promise.all([loadMedia(),loadMusic()]);render();});}
}

/* Estrutura única do painel administrativo aprovado. */
function adminNavigation(){return '';}
function adminOwnerName(){return loadAdminDisplaySettings().displayName || state.user?.user_metadata?.full_name || 'Carlos Sousa';}
function lcAdminDateLabel(){return new Intl.DateTimeFormat('pt-BR',{day:'numeric',month:'long',year:'numeric',timeZone:'America/Sao_Paulo'}).format(new Date());}
function lcAdminSidebar(){
 const item=(key,label,icon)=>'<button type="button" class="lc-admin-nav-item'+(adminView===key?' active':'')+'" data-admin-view="'+key+'"'+(adminView===key?' aria-current="page"':'')+'>'+lcAdminIcon(icon)+'<span>'+label+'</span></button>';
 const settings=loadAdminDisplaySettings();
 return '<aside class="lc-admin-sidebar" id="admin-sidebar"><div class="lc-admin-brand"><img src="assets/lacorte-logo.svg?v=modelo28" alt="La Corte Barbearia"><span>ADMINISTRAÇÃO</span></div><nav class="lc-admin-nav" aria-label="Menu administrativo">'+
 item('queue','Painel geral','overview')+item('online-orders','Pedidos online','history')+item('bookings','Reservas da fila','calendar')+item('fila','Fila','clients')+item('history','Histórico','history')+item('products','Produtos e estoque','products')+item('tv-commercial','Painel Comercial','overview')+item('expenses','Controle de gastos','expenses')+item('customers','Clientes','clients')+item('services','Serviços','services')+item('manage','Equipe','management')+item('plans','Planos','overview')+item('reports','Relatórios','reports')+item('settings','Configurações','settings')+
 '</nav><div class="lc-admin-sidebar-bottom"><button class="lc-admin-user" type="button" data-admin-view="settings" aria-label="Abrir meu perfil">'+profileAvatar(settings.photo,settings.crop)+'<span><strong>'+safe(adminOwnerName())+'</strong><small>Administrador • Barbeiro 1</small></span></button><button class="lc-admin-logout" type="button" data-admin-logout aria-label="Sair da conta">'+lcAdminIcon('logout')+'</button></div></aside>';
}
function mountAdminPage(title,description=''){
 rememberStaffView(adminView);
 setAppMode(true);setHeader('ADMINISTRAÇÃO LACORTE',title,description);actions.replaceChildren();notice.textContent='';
 const settings=loadAdminDisplaySettings();
 const saleAction=state.role==='admin'&&adminView==='fila'?'<div class="lc-admin-quick-actions"><button class="btn btn-primary" type="button" data-admin-product-sale>Vender só produto</button></div>':'';
 content.innerHTML='<div class="lc-admin-app">'+lcAdminSidebar()+'<main class="lc-admin-main"><div class="lc-admin-mobile-header"><button type="button" class="lc-admin-icon-btn" data-admin-menu aria-controls="admin-sidebar" aria-expanded="false" aria-label="Abrir menu administrativo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M3 12h18M3 18h18"/></svg></button><img src="assets/lacorte-logo.svg?v=modelo28" alt="La Corte Barbearia"><button type="button" class="lc-admin-mobile-profile" data-admin-view="settings" aria-label="Abrir meu perfil">'+profileAvatar(settings.photo,settings.crop)+'</button></div><header class="lc-admin-header"><div><h1>'+safe(title)+'</h1><p>'+safe(description)+'</p></div><div class="lc-admin-header-tools"><button class="lc-admin-icon-btn" type="button" data-admin-view="settings" aria-label="Configurações">'+lcAdminIcon('settings')+'</button><span class="lc-admin-date">'+lcAdminDateLabel()+'</span></div></header>'+saleAction+'<div class="lc-admin-module" data-admin-content></div><footer class="lc-admin-footer">Fila presencial • Sem pagamento online</footer></main></div>';
 document.body.classList.toggle('admin-display-compact',settings.density==='compact');
 const saleButton=content.querySelector('[data-admin-product-sale]');
 if(saleButton) saleButton.onclick=()=>openProductSaleDialog(saleButton);
 bindAdminNavigation();lcBindAdminSidebarActions();return content.querySelector('[data-admin-content]');
}
function bindAdminNavigation(){
 content.querySelectorAll('[data-admin-view]').forEach(button=>{
  if(button.dataset.navBound) return;button.dataset.navBound='1';
  button.addEventListener('click',()=>{
   document.body.classList.remove('admin-menu-open');
   adminView=button.dataset.adminView;
   if(adminView==='manage') renderAdminManagement('manage');
   else if(adminView==='services') renderAdminManagement('services');
   else if(adminView==='history') renderAdminReports('history');
   else if(adminView==='products') renderAdminProducts();
   else if(adminView==='tv-commercial') renderAdminTvCommercial();
   else if(adminView==='expenses') renderAdminExpenses();
   else if(adminView==='reports') renderAdminReports();
   else if(adminView==='online-orders') renderAdminOnlineOrders();
   else if(adminView==='bookings') renderStaffBookings();
   else if(adminView==='customers') renderAdminCustomers();
   else if(adminView==='plans') renderAdminPlans();
   else if(adminView==='visual') renderAdminTotemVisual();
   else if(adminView==='settings') renderAdminDisplaySettings();
   else if(adminView==='fila') renderAdminQueue();
   else renderAdminOverview();
  });
 });
}
function lcBindAdminSidebarActions(){
 setTimeout(startAdminOnlineWatch,0);
 content.querySelectorAll('[data-admin-logout]').forEach(button=>button.onclick=async()=>{
  button.disabled=true;const result=await db.auth.signOut();if(result.error){button.disabled=false;alert('Não foi possível sair. Tente novamente.');}
 });
 content.querySelectorAll('[data-admin-menu]').forEach(button=>button.onclick=()=>{
  const open=document.body.classList.toggle('admin-menu-open');button.setAttribute('aria-expanded',String(open));button.setAttribute('aria-label',open?'Fechar menu administrativo':'Abrir menu administrativo');
 });
}
function openAdminSection(target,view,title,description,message){
 if(target) return target;
 adminView=view;return mountAdminPage(title,description);
}
function showAdminLoading(target,message){target.innerHTML='<p class="muted" role="status">'+safe(message)+'</p>';return ()=>state.role==='admin'&&target.isConnected;}
function adminError(target,error,retry){
 if(!target.isConnected)return;
 target.innerHTML='<section class="summary admin-error"><h3>Não foi possível carregar</h3><p role="alert">'+safe(error.message||error)+'</p><button class="btn btn-primary" data-retry>Tentar novamente</button></section>';
 target.querySelector('[data-retry]').onclick=retry;
}
async function loadOverviewRows(start,end){
 const rows=[];
 for(let offset=0;;offset+=500){
  const result=await db.from('lacorte_queue').select('id,queue_date,status,total_amount,commission_amount,commission_percent,barber_id,payment_method').gte('queue_date',start).lte('queue_date',end).order('id').range(offset,offset+499);
  if(result.error)throw result.error;rows.push(...(result.data||[]));if((result.data||[]).length<500)return rows;
 }
}
async function loadAdminPaymentLines(ids){
 const linesByQueue={};
 for(let offset=0;offset<ids.length;offset+=50){
  const result=await db.from('lacorte_queue_payments').select('queue_id,payment_method,amount').in('queue_id',ids.slice(offset,offset+50));
  if(result.error)throw result.error;
  (result.data||[]).forEach(line=>(linesByQueue[line.queue_id]||=[]).push(line));
 }
 return linesByQueue;
}
function adminOverviewTotals(rows){
 const done=rows.filter(row=>row.status==='completed');
 const revenue=done.reduce((n,row)=>n+Number(row.total_amount||0),0);
 const commission=done.filter(row=>row.barber_id!=='barbeiro-1').reduce((n,row)=>n+Number(row.commission_amount||0),0);
 return {done,revenue,commission,afterCommission:Math.round((revenue-commission)*100)/100};
}
function lcAdminRevenueChart(values,end,start){
 const points=(values.length?values:[0]).map((value,i)=>({value:Number(value)||0,date:reportShiftDate(start,i)}));
 const max=Math.max(1,...points.map(p=>p.value));
 return '<div class="lc-revenue-total"><span>Total do período</span><strong>'+money(points.reduce((sum,p)=>sum+p.value,0))+'</strong></div><div class="lc-revenue-scroll" tabindex="0" role="region" aria-label="Faturamento diário. Deslize para consultar todas as datas."><div class="lc-revenue-bars" style="--day-count:'+points.length+'">'+points.map(p=>'<div class="lc-revenue-day"><div class="lc-revenue-track"><div class="lc-revenue-bar" style="height:'+Math.max(0,p.value/max*100)+'%"><strong>'+money(p.value)+'</strong></div></div><span>'+safe(p.date.slice(8)+'/'+p.date.slice(5,7))+'</span></div>').join('')+'</div></div>'+(points.length>7?'<p class="muted lc-revenue-hint">Deslize para os lados para ver todos os dias.</p>':'');
}
function lcAdminBarberRevenueChart(rows,team){
 const done=rows.filter(r=>r.status==='completed');
 const entries=team.filter(b=>b.active||done.some(r=>r.barber_id===b.id)).map(b=>({name:b.id==='barbeiro-1'?adminOwnerName():b.name,value:done.filter(r=>r.barber_id===b.id).reduce((sum,r)=>sum+Number(r.total_amount||0),0)}));
 const known=new Set(team.map(b=>b.id));const unknown=done.filter(r=>!known.has(r.barber_id)).reduce((sum,r)=>sum+Number(r.total_amount||0),0);
 if(unknown>0)entries.push({name:'Sem profissional identificado',value:unknown});
 const max=Math.max(1,...entries.map(e=>e.value));
 return '<p class="muted">Comparação de faturamento no período selecionado • valores antes das comissões.</p><div class="lc-barber-revenue-bars">'+(entries.map(e=>'<div class="lc-barber-revenue-row"><div><strong>'+safe(e.name)+'</strong><strong>'+money(e.value)+'</strong></div><div class="lc-barber-revenue-track"><span style="width:'+Math.max(0,e.value/max*100)+'%"></span></div></div>').join('')||'<p class="muted">Nenhum profissional encontrado.</p>')+'</div>';
}
function adminPaymentChart(totals,revenue){
 const labels={pix:'PIX',dinheiro:'Dinheiro',credito:'Crédito',debito:'Débito',outros:'Outros'};
 const colors=['#ff7900','#ffa54d','#ffd0a1','#c6c6c6','#696969'];let cursor=0;
 const entries=Object.entries(totals).filter(([key,value])=>key!=='outros'||value>0);
 const stops=entries.map(([key,value],i)=>{const begin=cursor;cursor+=revenue>0?value/revenue*100:0;return colors[i%colors.length]+' '+begin+'% '+cursor+'%';});
 return '<div class="admin-payment-chart"><div class="admin-donut" role="img" aria-label="Recebimentos por forma de pagamento" style="background:'+(revenue>0?'conic-gradient('+stops.join(',')+')':'#353535')+'"><div><strong>'+money(revenue)+'</strong><span>Total recebido</span></div></div><div class="admin-payment-legend">'+entries.map(([key,value],i)=>'<div><i style="background:'+colors[i%colors.length]+'"></i><span>'+labels[key]+'</span><strong>'+money(value)+'</strong></div>').join('')+'</div></div>';
}
async function renderAdminCommissionSettlement(target){
 const host=target.querySelector('#admin-commission-settlement');
 if(!host)return;
 try{
  const result=await db.rpc('lacorte_commission_summary');
  if(result.error)throw result.error;
  if(!host.isConnected)return;
  const pending=result.data?.pending||[],history=result.data?.history||[];
  const dateLabel=value=>value?String(value).slice(0,10).split('-').reverse().join('/'):'—';
  const paidDate=value=>new Date(value).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
  host.innerHTML='<h2>Pagamento de comissões</h2><p class="commission-note">Saldo pendente de todos os períodos</p>'+
   (pending.map(b=>'<article class="commission-pending"><div class="commission-entry-header"><strong class="commission-name">'+safe(b.barber_name)+'</strong>'+
    '<strong class="commission-amount">'+money(Number(b.amount))+'</strong></div>'+
    '<div class="commission-pending-footer"><p class="commission-meta">'+Number(b.appointments??b.services)+' atendimentos'+
    (b.product_sales?' • '+Number(b.product_sales)+' venda(s) avulsa(s)':'')+'<br>'+safe(dateLabel(b.period_start)+' a '+dateLabel(b.period_end))+'</p>'+
    '<button type="button" class="btn btn-primary" data-settle-commission="'+safe(b.barber_id)+'" '+(Number(b.amount)>0?'':'disabled')+'>Quitar comissão</button></div></article>'
   ).join('')||'<p class="commission-meta">Nenhuma comissão pendente.</p>')+
   '<section class="commission-history" aria-labelledby="commission-history-title"><h3 id="commission-history-title">Histórico de quitações</h3>'+
   (history.length?'<ul class="commission-history-list" role="list">'+history.map(h=>
    '<li><div class="commission-entry-header"><strong class="commission-name">'+safe(h.barber_name)+'</strong><strong class="commission-amount">'+money(Number(h.amount))+'</strong></div>'+
    '<p class="commission-meta">Período <span>'+safe(dateLabel(h.period_start)+' a '+dateLabel(h.period_end))+'</span></p>'+
    '<p class="commission-meta">Quitado em <time datetime="'+safe(h.paid_at)+'">'+safe(paidDate(h.paid_at))+'</time></p></li>'
   ).join('')+'</ul>':'<p class="commission-meta">Nenhuma quitação registrada.</p>')+'</section>';
  host.querySelectorAll('[data-settle-commission]').forEach(button=>button.onclick=async()=>{
   const b=pending.find(p=>p.barber_id===button.dataset.settleCommission);
   if(!b||!confirm('Confirma que já pagou '+money(Number(b.amount))+' a '+b.barber_name+'? O saldo será zerado e o pagamento ficará no histórico.'))return;
   host.querySelectorAll('button').forEach(el=>el.disabled=true);
   try{
    const response=await db.rpc('lacorte_settle_commission',{p_barber_id:b.barber_id,p_expected_amount:Number(b.amount),p_expected_count:Number(b.services)});
    if(response.error)throw response.error;
    alert('Comissão quitada: '+money(Number(response.data.amount)));
   }catch(error){alert('Não foi possível quitar: '+error.message);}
   finally{if(host.isConnected)renderAdminCommissionSettlement(target);}
  });
 }catch(error){if(host.isConnected)host.textContent='Não foi possível carregar as comissões: '+error.message;}
}
async function renderAdminOverview(){
 if(state.role!=='admin')return;
 if(adminView==='fila')return renderAdminQueue();
 adminView='queue';const target=mountAdminPage('Painel geral','Sua barbearia em um só lugar.');
 showAdminLoading(target,'Carregando visão geral...');
 try{
  adminOverviewPeriod??=loadAdminDisplaySettings().period||'month';
  const period=adminOverviewPeriod,selected=adminOverviewBarber,today=localQueueDate();
  const range=period==='custom'?adminOverviewCustomRange:reportDateRange(period);
  const planStart=range.start+'T00:00:00-03:00',planEnd=reportShiftDate(range.end,1)+'T00:00:00-03:00';
  const [allRows,queueRows,teamResult,standaloneSales,planResult]=await Promise.all([
   loadOverviewRows(range.start,range.end),loadQueueRows(),
   db.from('barbers').select('id,name,active,commission_percent,product_sales_enabled').order('id'),
   loadStandaloneProductSales(range),
   db.from('lacorte_customer_plans').select('id,customer_id,monthly_price,paid_at,payment_method').not('paid_at','is',null).gte('paid_at',planStart).lt('paid_at',planEnd)
  ]);
  if(planResult.error)throw planResult.error;
  const saleRows=standaloneSales.map(sale=>({...sale,barber_id:sale.barber_id||'barbeiro-1',queue_date:productSaleDay.format(new Date(sale.created_at)),status:'completed'}));
  const planRows=(planResult.data||[]).map(sale=>{
   const day=productSaleDay.format(new Date(sale.paid_at));
   const matching=allRows.find(row=>row.status==='completed'&&row.customer_id===sale.customer_id&&row.queue_date===day);
   return {...sale,barber_id:matching?.barber_id||'barbeiro-1',queue_date:day,total_amount:Number(sale.monthly_price||0),commission_amount:0,payment_method:sale.payment_method,status:'completed'};
  });
  const financialRows=[...allRows,...saleRows,...planRows];
  if(teamResult.error)throw teamResult.error;
  const rows=financialRows.filter(row=>selected==='all'||row.barber_id===selected);
  const totals=adminOverviewTotals(rows);const payments={pix:0,dinheiro:0,credito:0,debito:0,outros:0};
  const normalizeOverviewPaymentMethod=value=>{
   const method=String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/[\s_-]+/g,'');
   if(['pix'].includes(method))return 'pix';
   if(['dinheiro','cash','especie'].includes(method))return 'dinheiro';
   if(['credito','credit','cartaocredito','creditcard'].includes(method))return 'credito';
   if(['debito','debit','cartaodebito','debitcard'].includes(method))return 'debito';
   if(['outro','outros'].includes(method))return 'outros';
   return 'outros';
  };
  const addOverviewPayment=(method,amount)=>{payments[normalizeOverviewPaymentMethod(method)]+=Number(amount||0);};
  const ids=allRows.filter(row=>row.status==='completed'&&(selected==='all'||row.barber_id===selected)).map(row=>row.id);
  const paymentLines=await loadAdminPaymentLines(ids);
  allRows.filter(row=>row.status==='completed'&&(selected==='all'||row.barber_id===selected)).forEach(row=>{
   const lines=paymentLines[row.id];
   if(lines?.length){lines.forEach(line=>addOverviewPayment(line.payment_method,line.amount));}
   else addOverviewPayment(row.payment_method,row.total_amount);
  });
  saleRows.filter(row=>selected==='all'||row.barber_id===selected).forEach(row=>addOverviewPayment(row.payment_method,row.total_amount));
  planRows.filter(row=>selected==='all'||row.barber_id===selected).forEach(row=>addOverviewPayment(row.payment_method,row.total_amount));
  if(!target.isConnected||period!==adminOverviewPeriod||selected!==adminOverviewBarber)return;
  const days=new Map();for(let day=range.start;day<=range.end;day=reportShiftDate(day,1))days.set(day,0);
  totals.done.forEach(row=>days.set(row.queue_date,(days.get(row.queue_date)||0)+Number(row.total_amount||0)));
  const waiting=queueRows.filter(row=>row.status==='waiting'&&row.queue_date===today);
  const team=teamResult.data||[];
  const metrics=[['Faturamento',money(totals.revenue),'Recebido no período','reports'],['Comissão do barbeiro 2',money(totals.commission),String(team.find(b=>b.product_sales_enabled)?.commission_percent??50)+'% nos serviços e 5% nos produtos','services'],['Após comissão do barbeiro 2',money(totals.afterCommission),'Antes das despesas','overview'],['Atendimentos',String(ids.length),'Concluídos no período','calendar']];
  const filterOptions='<option value="all">Todos os barbeiros</option>'+team.map(b=>'<option value="'+safe(b.id)+'"'+(selected===b.id?' selected':'')+'>'+safe(b.name)+'</option>').join('');
  const customStart=adminOverviewCustomRange?.start||today;
  const customEnd=adminOverviewCustomRange?.end;
  const dateLabel=date=>date.split('-').reverse().join('/');
  const overviewLabel=period==='custom'?dateLabel(range.start)+(range.start===range.end?'':' a '+dateLabel(range.end)):range.label;
  target.innerHTML='<div class="admin-overview-filters"><div class="admin-periods" role="group" aria-label="Período da visão geral">'+Object.entries({today:'Dia',week:'Semana',fortnight:'Quinzena',month:'Mês'}).map(([key,label])=>'<button type="button" data-overview-period="'+key+'" aria-pressed="'+(period===key)+'">'+label+'</button>').join('')+
  '<button type="button" data-overview-custom aria-controls="admin-overview-dates" aria-expanded="'+(period==='custom')+'" aria-pressed="'+(period==='custom')+'">Personalizado</button></div><select aria-label="Filtrar por barbeiro" id="admin-overview-barber">'+filterOptions+'</select></div>'+
  '<form id="admin-overview-dates" class="admin-overview-dates"'+(period==='custom'?'':' hidden')+'><label>Data inicial<input type="date" name="start" value="'+safe(customStart)+'" required></label>'+
  '<label>Data final (opcional)<input type="date" name="end" value="'+safe(customEnd&&customEnd!==customStart?customEnd:'')+'"></label>'+
  '<button type="submit" class="btn btn-primary">Aplicar</button><p class="muted" role="alert" hidden></p></form>'+
  '<section class="lc-metric-grid" aria-label="Indicadores do período">'+metrics.map(([label,value,note,icon])=>'<article class="lc-metric-card"><div class="lc-metric-icon">'+lcAdminIcon(icon)+'</div><div><span>'+label+'</span><strong>'+value+'</strong><small>'+note+'</small></div></article>').join('')+'</section>'+
  '<section class="lc-admin-compact-charts"><article class="lc-admin-card lc-revenue-overview"><h2>Faturamento por dia</h2><p class="muted">'+safe(overviewLabel)+' • '+(selected==='all'?'Todos os barbeiros':safe(team.find(b=>b.id===selected)?.name||'Barbeiro selecionado'))+'</p>'+lcAdminRevenueChart([...days.values()],range.end,range.start)+'</article>'+
  '<article class="lc-admin-card"><h2>Resultado por barbeiro</h2><div class="report-table-wrap"><table class="admin-team-results"><thead><tr><th>Profissional</th><th>Faturamento</th><th>Comissão</th><th>Resultado líquido</th></tr></thead><tbody>'+team.filter(b=>b.active||totals.done.some(row=>row.barber_id===b.id)).map(b=>{const own=totals.done.filter(row=>row.barber_id===b.id);const revenue=own.reduce((n,row)=>n+Number(row.total_amount||0),0);const commission=b.id==='barbeiro-1'?0:own.reduce((n,row)=>n+Number(row.commission_amount||0),0);return '<tr><th scope="row">'+safe(b.id==='barbeiro-1'?adminOwnerName()+' • Barbeiro 1':b.name)+'</th><td>'+money(revenue)+'</td><td>'+(b.id==='barbeiro-1'?'—':money(commission))+'</td><td>'+money(revenue-commission)+'</td></tr>';}).join('')+'</tbody></table></div></article><article class="lc-admin-card"><h2>Recebimentos por forma</h2>'+adminPaymentChart(payments,totals.revenue)+'</article></section>'+
  '<section class="lc-admin-card"><div class="lc-card-heading"><div><h2>Fila de hoje</h2><span class="admin-queue-count">'+waiting.length+' aguardando</span></div><button type="button" class="lc-text-action" data-admin-view="fila">Ver fila ›</button></div><div class="admin-overview-queue">'+(waiting.slice(0,3).map(row=>'<article><strong class="admin-queue-ticket">#'+safe(queueTicketNumber(row))+'</strong><div><strong>'+safe(row.participant_name||[row.customer?.first_name,row.customer?.last_name].filter(Boolean).join(' ')||'Cliente')+'</strong><span>'+safe((row.items||[]).map(i=>i.service_name).join(' + '))+'</span></div><strong>'+money(Number(row.total_amount||0))+'</strong><button class="btn btn-outline" data-call="'+safe(row.id)+'">Chamar</button></article>').join('')||'<p class="admin-empty">Nenhum cliente aguardando hoje.</p>')+'</div></section>'+
  '<section class="lc-admin-card" id="admin-commission-settlement"><p>Carregando comissões...</p></section>';
  const customButton=target.querySelector('[data-overview-custom]');
  const dateForm=target.querySelector('#admin-overview-dates');
  customButton.onclick=()=>{
   dateForm.hidden=!dateForm.hidden;
   customButton.setAttribute('aria-expanded',String(!dateForm.hidden));
   if(!dateForm.hidden)dateForm.elements.start.focus();
  };
  dateForm.onsubmit=event=>{
   event.preventDefault();
   const start=dateForm.elements.start.value,end=dateForm.elements.end.value||start;
   const error=dateForm.querySelector('[role=alert]');
   if(!start||end<start){
    error.textContent='A data final deve ser igual ou posterior à data inicial.';
    error.hidden=false;
    return;
   }
   adminOverviewCustomRange={start,end};
   adminOverviewPeriod='custom';
   renderAdminOverview();
  };
  target.querySelectorAll('[data-overview-period]').forEach(button=>button.onclick=()=>{adminOverviewPeriod=button.dataset.overviewPeriod;renderAdminOverview();});
  target.querySelector('#admin-overview-barber').onchange=function(){adminOverviewBarber=this.value;renderAdminOverview();};
  target.querySelectorAll('[data-call]').forEach(button=>button.onclick=()=>openQueueCallDialog(button.dataset.call,target,renderAdminOverview));
  bindAdminNavigation();
  renderAdminCommissionSettlement(target);
 }catch(error){adminError(target,error,renderAdminOverview);}
}

async function renderAdminShopSettings(target){
 if(state.role!=='admin')return;
 const current=showAdminLoading(target,'Carregando dados da barbearia...');
 try{
  const result=await db.from('lacorte_shop_settings').select('*').eq('id',1).single();
  if(result.error)throw result.error;if(!current())return;const values=result.data;
  target.innerHTML='<form class="summary admin-form" id="admin-shop-settings"><h3>Dados da barbearia</h3><p class="muted">As alterações são salvas para todos os dispositivos e aparecem no totem ao recarregar.</p><label>Nome da barbearia<input name="display_name" maxlength="80" required value="'+safe(values.display_name)+'"></label><label>Frase de apresentação<input name="slogan" maxlength="160" required value="'+safe(values.slogan)+'"></label><label>Dias de funcionamento<input name="opening_days" maxlength="80" required value="'+safe(values.opening_days)+'"></label><div class="report-date-fields"><label>Abertura<input name="opening_time" type="time" required value="'+safe(values.opening_time.slice(0,5))+'"></label><label>Fechamento<input name="closing_time" type="time" required value="'+safe(values.closing_time.slice(0,5))+'"></label></div><label>WhatsApp com código do país<input name="whatsapp" inputmode="tel" pattern="[0-9]{10,15}" maxlength="15" required value="'+safe(values.whatsapp)+'"></label><label>Instagram (sem @)<input name="instagram" pattern="[A-Za-z0-9_.]{1,30}" maxlength="30" required value="'+safe(values.instagram)+'"></label><button class="btn btn-primary" type="submit">Salvar dados da barbearia</button><p role="status" aria-live="polite"></p></form>';
  const form=target.querySelector('form');
  const hours=form.querySelector('.report-date-fields');
  if(hours){const interval=document.createElement('div');interval.className='report-date-fields';interval.innerHTML='<label>Início do intervalo<input name="lunch_start" type="time" required value="'+safe(values.lunch_start.slice(0,5))+'"></label><label>Retorno do almoço<input name="lunch_end" type="time" required value="'+safe(values.lunch_end.slice(0,5))+'"></label>';hours.after(interval);}
  form.onsubmit=async function(event){
   event.preventDefault();const f=form.elements,status=form.querySelector('[role=status]');
   if(!(f.opening_time.value<f.lunch_start.value&&f.lunch_start.value<f.lunch_end.value&&f.lunch_end.value<f.closing_time.value)){status.textContent='Confira a ordem dos horários de abertura, almoço, retorno e fechamento.';return;}
   const data={display_name:f.display_name.value.trim(),slogan:f.slogan.value.trim(),opening_days:f.opening_days.value.trim(),opening_time:f.opening_time.value,lunch_start:f.lunch_start.value,lunch_end:f.lunch_end.value,closing_time:f.closing_time.value,whatsapp:f.whatsapp.value.trim(),instagram:f.instagram.value.trim(),updated_at:new Date().toISOString()};
   const fields=[...form.elements];fields.forEach(field=>field.disabled=true);status.textContent='Salvando...';
   try{const result=await db.from('lacorte_shop_settings').update(data).eq('id',1).select('id').single();if(result.error||!result.data)throw result.error||new Error('Dados não retornados.');status.textContent='Dados salvos. Recarregue o totem para aplicar.';}
   catch(error){status.textContent='Não foi possível salvar. '+error.message;}
   finally{fields.forEach(field=>field.disabled=false);}
  };
 }catch(error){adminError(target,error,()=>renderAdminShopSettings(target));}
}


/* Pedidos Pix online: fila de aprovação dentro do painel administrativo. */
let adminOnlineOrderTimer=null,adminOnlineAudio=null,adminOnlineSoundReady=false;
let adminOnlineKnownOrders=new Set(),adminOnlinePendingSounds=0;
function adminOnlineBeep(){
 if(!adminOnlineSoundReady||!adminOnlineAudio||adminOnlineAudio.state!=="running"){
  adminOnlinePendingSounds=Math.min(adminOnlinePendingSounds+1,3);
  return;
 }
 try{
  const ctx=adminOnlineAudio,now=ctx.currentTime;
  for(let i=0;i<8;i++){
   const at=now+i*.23,osc=ctx.createOscillator(),gain=ctx.createGain();
   osc.type="triangle";osc.frequency.setValueAtTime([784,988,1175,1568][i%4],at);
   gain.gain.setValueAtTime(.001,at);
   gain.gain.linearRampToValueAtTime(.85,at+.015);
   gain.gain.exponentialRampToValueAtTime(.001,at+.19);
   osc.connect(gain);gain.connect(ctx.destination);osc.start(at);osc.stop(at+.20);
  }
 }catch(e){console.warn("Alarme de pedidos indisponível",e)}
}
async function adminOnlineUnlockSound(){
 if(adminOnlineSoundReady&&adminOnlineAudio?.state==="running")return;
 try{
  const AudioContextClass=window.AudioContext||window.webkitAudioContext;
  if(!AudioContextClass)return;
  adminOnlineAudio=adminOnlineAudio||new AudioContextClass();
  await adminOnlineAudio.resume();
  adminOnlineSoundReady=adminOnlineAudio.state==="running";
  if(adminOnlineSoundReady&&adminOnlinePendingSounds&&state.role==="admin"&&adminOnlineKnownOrders.size){
   adminOnlinePendingSounds=0;adminOnlineLastAlert=Date.now();adminOnlineBeep();
  }
 }catch(e){console.warn("Som aguardando interação do navegador",e)}
}
let adminOnlineLastAlert=0;
let adminPendingBookings=[],adminBookingPollAt=0;
function adminOnlineTrackOrders(rows){
 const ids=new Set([...(rows||[]).map(x=>x.order_id),...adminPendingBookings.map(x=>x.id)]);
 const fresh=[...ids].some(id=>!adminOnlineKnownOrders.has(id));
 const now=Date.now();
 if(!ids.size){adminOnlineLastAlert=0;adminOnlinePendingSounds=0;}
 else if(fresh||now-adminOnlineLastAlert>=10000){adminOnlineLastAlert=now;adminOnlineBeep();}
 adminOnlineKnownOrders=ids;
 return ids;
}
// A ativação de áudio é automática no primeiro toque/clique, exigência do navegador.
document.addEventListener("pointerdown",adminOnlineUnlockSound,{passive:true});
document.addEventListener("keydown",adminOnlineUnlockSound);
document.addEventListener("click",adminOnlineUnlockSound,true);
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&adminOnlineAudio&&adminOnlineAudio.state==="suspended")adminOnlineAudio.resume().catch(()=>{});});
async function renderAdminOnlineOrders(){
 if(state.role!=="admin")return;
 const target=openAdminSection(null,"online-orders","Pedidos online","Confirme o recebimento do Pix antes de liberar a senha.");
 target.innerHTML='<section class="summary" style="padding:18px;border-radius:16px"><div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between"><h3>Pedidos aguardando pagamento</h3><div><button type="button" class="btn" id="online-refresh">Atualizar</button></div></div><p class="muted">Pedidos válidos somente até 23h59 do dia da solicitação (horário de Brasília). À meia-noite, pedidos pendentes são cancelados. O comprovante não comprova o crédito bancário.</p><div id="online-order-list" role="status">Carregando pedidos...</div></section>';
 const list=target.querySelector("#online-order-list"),refreshButton=target.querySelector("#online-refresh");
 if(adminOnlineOrderTimer)clearInterval(adminOnlineOrderTimer);
 let busy=false;
 const load=async()=>{
  if(busy||!target.isConnected||adminView!=="online-orders")return;
  busy=true;
  try{
   const {data,error}=await db.rpc("lacorte_whatsapp_pending");
   if(error)throw error;
   const rows=data||[];adminOnlineTrackOrders(rows);list.replaceChildren();
   const cpfs=rows.length?await db.rpc("lacorte_admin_order_cpfs",{p_order_ids:rows.map(o=>o.order_id)}):{data:[],error:null};
   if(cpfs.error)throw new Error("Não foi possível consultar os CPFs dos pedidos.");
   const cpfByOrder=Object.fromEntries((cpfs.data||[]).map(x=>[x.order_id,x.cpf]));
   if(!rows.length){list.textContent="Nenhum pedido pendente.";return;}
   for(const order of rows){
    const card=document.createElement("article");card.className="summary";card.style.cssText="margin-top:12px;padding:15px;border:1px solid #48413a;border-radius:14px";
    const h=document.createElement("h3");h.textContent=order.customer_name||"Cliente sem nome";
    const info=document.createElement("p");info.textContent="Pedido #"+String(order.order_id).replace(/-/g,"").slice(0,8).toUpperCase()+" • "+order.service_name+" • "+Number(order.amount).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
    const status=document.createElement("p");status.textContent="Pix aguardando confirmação";status.style.color="#ff7900";
    const button=document.createElement("button");button.className="btn btn-primary";button.textContent="Confirmar Pix recebido • Liberar senha";
    button.onclick=async()=>{
     if(!confirm("Você conferiu no banco o recebimento de "+Number(order.amount).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})+" do cliente "+order.customer_name+"?"))return;
     button.disabled=true;
     try{const {data:approved,error:approvalError}=await db.rpc("lacorte_whatsapp_approve",{p_order_id:order.order_id});
      if(approvalError)throw approvalError;
      const ticket=approved?.[0]?.ticket_number;
      if(!ticket)throw new Error("O servidor não retornou uma senha.");
      alert("Pagamento aprovado. Senha #"+ticket+" liberada.");
      await loadAfterApproval();
     }catch(e){alert("Não foi possível liberar a senha: "+e.message);button.disabled=false}
    };
    const remove=document.createElement("button");remove.className="btn";remove.textContent="Remover pedido não pago";remove.style.cssText="margin-left:8px;background:#352023;color:#ffb3b3;border:1px solid #7e4148";
    remove.onclick=async()=>{
     if(!confirm("Remover o pedido #"+String(order.order_id).replace(/-/g,"").slice(0,8).toUpperCase()+" de "+order.customer_name+"? Esta ação cancela o pedido não pago e não gera senha."))return;
     remove.disabled=true;button.disabled=true;
     try{const {error}=await db.rpc("lacorte_whatsapp_cancel",{p_order_id:order.order_id});if(error)throw error;await loadAfterApproval();}
     catch(e){alert("Não foi possível remover o pedido: "+e.message);remove.disabled=false;button.disabled=false}
    };
    const cpf=document.createElement("p");cpf.textContent="CPF: "+(cpfByOrder[order.order_id]||"Não informado");
    card.append(h,info,cpf,status,button,remove);list.append(card);
   }
  }catch(e){list.textContent="Erro ao consultar pedidos: "+e.message}
  finally{busy=false}
 };
 const loadAfterApproval=()=>new Promise(resolve=>{setTimeout(async()=>{await load();resolve()},0)});
 refreshButton.onclick=load;
 await load();
 adminOnlineOrderTimer=setInterval(()=>{if(!document.hidden&&target.isConnected&&adminView==="online-orders")load();else if(!target.isConnected){clearInterval(adminOnlineOrderTimer);adminOnlineOrderTimer=null}},1500);
}


let adminOnlineWatchTimer=null,adminOnlineWatchSeen=null;
function startAdminOnlineWatch(){
 if(adminOnlineWatchTimer||state.role!=="admin")return;
 let polling=false;
 const poll=async()=>{
  if(state.role!=="admin"||polling)return;
  polling=true;
  try{
   const {data,error}=await db.rpc("lacorte_whatsapp_pending");if(error)return;
   if(Date.now()-adminBookingPollAt>=5000){adminBookingPollAt=Date.now();const b=await db.rpc('lacorte_booking_action',{p_action:'staff',p_payload:{}});if(!b.error)adminPendingBookings=(b.data||[]).filter(r=>r.status==='pending');}
   adminOnlineTrackOrders(data||[]);
   const ids=new Set((data||[]).map(x=>x.order_id));
   const button=content.querySelector('[data-admin-view="online-orders"] span');
   if(button)button.textContent="Pedidos online"+(ids.size?" ("+ids.size+")":"");
   const bookingButton=content.querySelector('[data-admin-view="bookings"] span');if(bookingButton)bookingButton.textContent='Reservas da fila'+(adminPendingBookings.length?' ('+adminPendingBookings.length+')':'');
  }catch(e){console.warn("Não foi possível consultar pedidos online",e)}finally{polling=false}
 };
 poll();adminOnlineWatchTimer=setInterval(poll,1000);
 document.addEventListener("visibilitychange",()=>{if(!document.hidden)poll()});
 if(navigator.serviceWorker)navigator.serviceWorker.addEventListener("message",poll);
}

let adminPushSetupRunning=false,adminPushSetupDone=false;
function adminPushKeyBytes(base64){
 const padding="=".repeat((4-base64.length%4)%4);
 const raw=atob((base64+padding).replace(/-/g,"+").replace(/_/g,"/"));
 return Uint8Array.from(raw,ch=>ch.charCodeAt(0));
}
async function adminEnsurePush(){
 if(adminPushSetupRunning||adminPushSetupDone||state.role!=="admin")return;
 if(!("serviceWorker" in navigator)||!("PushManager" in window)||!("Notification" in window))return;
 if(Notification.permission==="denied")return;
 adminPushSetupRunning=true;
 try{
  const permission=Notification.permission==="granted"?"granted":await Notification.requestPermission();
  if(permission!=="granted")return;
  const response=await fetch("https://xwctsfpqwugygxpsrcfw.supabase.co/functions/v1/lacorte-online-push",{cache:"no-store"});
  if(!response.ok)throw new Error("Servidor push indisponível");
  const config=await response.json();
  if(!config.ready||!config.publicKey)throw new Error("Servidor push ainda não configurado");
  const reg=await navigator.serviceWorker.ready;
  let sub=await reg.pushManager.getSubscription();
  if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:adminPushKeyBytes(config.publicKey)});
  const json=sub.toJSON();
  const {error}=await db.rpc("lacorte_admin_push_register",{p_endpoint:json.endpoint,p_p256dh:json.keys.p256dh,p_auth:json.keys.auth});
  if(error)throw error;
  adminPushSetupDone=true;
 }catch(e){console.warn("Push não configurado:",e.message)}
 finally{adminPushSetupRunning=false}
}
document.addEventListener("pointerdown",()=>{if(state.role==="admin")adminEnsurePush()},{passive:true});

setInterval(()=>{if(state.role==="admin"){startAdminOnlineWatch();if(typeof Notification!=="undefined"&&Notification.permission==="granted")adminEnsurePush();}},1000);
