import React from 'react';
import { buildContext } from '../domain/context.js';
import { TEMPLATE_BY_CODE } from '../domain/schema.js';

function Lines({ lines, className = '' }) {
  return (
    <div className={className}>
      {lines.filter(Boolean).map((line, i) => <div key={i}>{line}</div>)}
    </div>
  );
}

function InvoicePreview({ ctx, tpl }) {
  const isGlobal = tpl.family === 'global';
  return (
    <div className="doc-invoice">
      <table className="inv-table">
        <tbody>
          <tr><td colSpan={4} className="inv-title">INVOICE</td></tr>
          <tr><td colSpan={2} /><td colSpan={2} className="blue">INVOICE NO:{ctx.invoice_no}</td></tr>
          <tr><td colSpan={2} /><td colSpan={2} className="blue">INVOICE DATE: {ctx.invoice_date_slash}</td></tr>
          <tr><td colSpan={2} className="blue bold">SHIPPER DETAILS</td><td colSpan={2} className="blue bold">CONSIGNEE DETAILS</td></tr>
          <tr>
            <td colSpan={2} className="blue bold">COMPANY: {ctx.seller_name_en}</td>
            <td colSpan={2} className="red bold">{isGlobal ? 'COMPANY:' : 'COMPANY：'}{ctx.buyer_name}</td>
          </tr>
          <tr>
            <td colSpan={2} className="blue">ADD: {ctx.seller_address}</td>
            <td colSpan={2} className="red">ADD: {ctx.buyer_address}</td>
          </tr>
          <tr>
            <td colSpan={2} className="blue">ATTN: {ctx.sales_name_en}</td>
            <td colSpan={2} className="red">ATTN: {ctx.buyer_contact}</td>
          </tr>
          <tr>
            <td colSpan={2} className="blue">TEL: {ctx.sales_phone}</td>
            <td colSpan={2} className="blue">{isGlobal ? 'Tel:' : 'TEL:'} {ctx.buyer_phone}</td>
          </tr>
          <tr className="inv-head">
            <td>NUMBER OF<br />PACKAGES</td>
            <td>PRODUCT<br />DESCRIPTIONS</td>
            <td>Details</td>
            <td>Freight Fee<br />({ctx.currency})</td>
          </tr>
          <tr className="inv-values">
            <td className="red">{ctx.package_qty}</td>
            <td className="red">{ctx.goods_description}</td>
            <td className="red">{ctx.currency}</td>
            <td className="red">{ctx.invoice_amount}</td>
          </tr>
          <tr>
            <td colSpan={3} className="blue bold center">Total</td>
            <td className="red bold">{ctx.invoice_amount}</td>
          </tr>
        </tbody>
      </table>
      <div className="inv-account blue">
        {isGlobal ? (
          <>
            <div>Account Name: {ctx.invoice_account_name}</div>
            <div>Account Number: {ctx.invoice_account_no}</div>
            <div>Bank Name: {ctx.bank_name}</div>
            <div>Bank Address: {ctx.bank_address}</div>
          </>
        ) : (
          <>
            <div>Company name: {ctx.invoice_account_name}</div>
            <div>Account: {ctx.invoice_account_no}</div>
            <div>swiftcode: {ctx.invoice_swift}</div>
            <div>Bank name: {ctx.bank_name}</div>
            <div>Bank address: {ctx.bank_address}</div>
          </>
        )}
      </div>
      <div className="inv-origin blue"><span className="bold">ORIGIN:</span> Made in China</div>
      <div className="inv-sign blue"><span>SIGNATURE:________________</span><span>SIGNATURE:________________</span></div>
    </div>
  );
}

const CONTRACT_CLAUSES = [
  {
    cn: '合同有效时间：从买方将货物交给卖方开始—以买方收到货物凭证为准，一直到卖方将货物运送至买方指定地点结束。',
    en: 'Contract Period — The contract period shall be from the date when party B receives the goods to the date when party A designates the consignee to receive the goods and sign for confirmation of receipt.',
  },
  {
    cn: '3.1 在规定时间内，根据运单，将货物运送至买方指定地点、指定收货人，且填写正确收货人的身份信息。',
    en: 'First, according to the requirements of the waybill, within the prescribed time limit, carry the goods to the appointed place and consignee specified by party A, and fill in the consignee\'s ID number.',
  },
  {
    cn: '3.2 卖方应保证货物在运输途中的安全，数量不可短缺。卖方承担所有因延期送达、货物短缺、损坏，以及不可抗力以外的恶化和污染所带来的直接以及间接损失。',
    en: 'Party B shall be responsible for the safety of the goods and ensure there is no shortage or damage. Party B shall bear all direct and indirect losses caused by overdue delivery, loss, shortage, damage, deterioration and pollution other than force majeure.',
  },
  {
    cn: '5.1 货物由买方客户完整包装后送至卖方的仓库，卖方在收到货物开始应高度重视，以保证将货物安全准时送达至合同约定地点收货人手上。',
    en: 'The goods delivered by party A to party B are all production materials provided by party A\'s customer. Party B shall attach great importance to such materials to ensure that the goods are delivered on time and safely.',
  },
  {
    cn: '5.2 因不可抗力因素导致的货物缺失、短少、破损，卖方应依据运单的货物价值 2 倍 赔偿。',
    en: 'Goods loss, shortage or damage in transportation not caused by force majeure of natural disasters: Party B should pay party A double price according to the waybill record.',
  },
  {
    cn: '5.3 因自然灾害或不可抗力因素导致货物不能到达指定目的地的，卖方应及时通知买方，以便买方可以协调客户另外指定目的地。',
    en: 'If caused by natural disasters or force majeure the goods cannot arrive at the destination, party B shall notify party A in time so that party A can coordinate with customers and deliver the goods to the specified location.',
  },
  {
    cn: '争议解决：若存在争议，双方应友好协商。若协商不能解决，则将分歧提交买方所在地法院。',
    en: 'Contract dispute resolution — In case of any dispute, both parties shall solve the dispute through friendly negotiation. If the negotiation fails, either party shall have the right to file a lawsuit with the court at the place where party A is located.',
  },
  {
    cn: '7.1 在一方单方面违约的情况下，另一方有权终止合同。',
    en: 'In case of unilateral breach, the other party shall have the right to terminate the contract at any time.',
  },
  {
    cn: '7.2 因不可抗力造成合同不能履行的情况下，买卖双方都不算违约。',
    en: 'Neither party shall be liable for breach of contract if the performance of this contract cannot be performed due to force majeure.',
  },
  {
    cn: '7.3 此合同一式四份，买方执三份，卖方执一份，其附件具有同等效力。',
    en: 'This contract is made in quadruplicate. Party A has three copies and Party B has one copy. All other annexes relating to this contract shall be equally authentic.',
  },
  {
    cn: '7.4 其他未在此合同中提及的双方应在相互理解互利基础上解决，若双方签署补充协议，应视为与本合同具有同等法律效力。',
    en: 'Matters not mentioned here shall be settled by both parties through consultation on the principle of mutual benefit. If both parties enter into a supplementary agreement, it shall have the same legal effect as this contract.',
  },
];

function ContractPreview({ ctx, tpl }) {
  return (
    <div className="doc-contract">
      <h1>Contract agreement</h1>
      <p className="ct-strong">Contract NO :{ctx.contract_no}</p>
      <p className="ct-strong">Date:{ctx.contract_date_slash}</p>
      <p>Part A (the buyer)：{ctx.buyer_name}</p>
      <p>Part B (the seller)： {ctx.seller_name_en}（{ctx.seller_name_cn}）</p>
      <p>本合同在买卖双方自愿基础上，根据{ctx.buyer_country_cn}以及中国相关法律，本着合作共赢的理念签订以下合同条款。</p>
      <p className="ct-en">This contract is based on {ctx.buyer_country_en} contract law and the contract law of the People's Republic of China. On the premise of mutual agreement, in line with the principle of safeguarding the rights and interests of both sides, equality and mutual benefit, justice and equity, and on the basis of voluntary will, the parties conclude the contract with mutual agreement.</p>
      <h2>合同明细</h2>
      <table className="ct-table">
        <thead><tr><th>货物品名 name</th><th>规格/描述</th><th>数量/包装</th><th>总价 total value</th><th>目的地</th></tr></thead>
        <tbody>
          <tr><td>{ctx.goods_description}</td><td>{ctx.package_qty}<br />G.W. {ctx.gross_weight}<br />Meas. {ctx.volume}</td><td>{ctx.package_qty}</td><td>{ctx.currency}{ctx.contract_total}</td><td>{ctx.destination_label}</td></tr>
          <tr><td colSpan={3} className="right bold">Total USD</td><td>{ctx.currency}{ctx.contract_total}</td><td /></tr>
        </tbody>
      </table>
      <h2>卖方义务</h2>
      {CONTRACT_CLAUSES.slice(0, 3).map((c, i) => <p key={i}>{c.cn}</p>)}
      <h2>付款方式以及银行信息</h2>
      <p>买方 TT 全款支付，卖方银行信息见下：</p>
      {tpl.family === 'global' ? (
        <div className="ct-bank">
          <p>Account Name：{ctx.account_name}</p>
          <p>Account: {ctx.contract_account_no}</p>
          <p>Bank Name：{ctx.bank_name}</p>
          <p>Bank address : {ctx.bank_address}</p>
          <p>Swiftcode ：{ctx.swift_code}</p>
          <p>CNAPS :{ctx.cnaps}</p>
          <p>Post code: {ctx.postcode}</p>
        </div>
      ) : (
        <div className="ct-bank">
          <p>Company Name: {ctx.seller_name_en}</p>
          <p>Account: {ctx.contract_account_no}</p>
          <p>Bank Name：{ctx.bank_name}</p>
          <p>Bankaddress:{ctx.bank_address} swiftcode：{ctx.swift_code}</p>
          <p>CNAPS:{ctx.cnaps}</p>
        </div>
      )}
      <h2>破损责任 / Liability for damage</h2>
      {CONTRACT_CLAUSES.slice(3, 6).map((c, i) => <p key={i}>{c.cn}</p>)}
      <h2>争议解决 / Contract dispute resolution</h2>
      <p>{CONTRACT_CLAUSES[6].cn}</p>
      <h2>7. 其他 / ELSE</h2>
      {CONTRACT_CLAUSES.slice(7).map((c, i) => <p key={i}>{c.cn}</p>)}
      <div className="ct-sign">
        <div><strong>Part A:</strong> {ctx.buyer_name}</div>
        <div><strong>Part B:</strong> {ctx.seller_name_en}</div>
        <div className="ct-sign-row"><span>Legal Person Signature:</span><span>Legal Person Signature:</span></div>
        <div className="ct-sign-row"><span>Time:{ctx.contract_date_dot}</span><span>Time:{ctx.contract_date_dot}</span></div>
      </div>
    </div>
  );
}

function paymentPhrase(payments) {
  if (!payments.length) return '';
  const parts = payments.map((p) => `于${p.date_cn}付的一笔款项${p.gross_text}`);
  if (parts.length === 1) return parts[0];
  return parts.slice(0, -1).join('、') + '和' + parts[parts.length - 1];
}

function CommitmentPreview({ ctx }) {
  const payments = ctx.payment_entries || [];
  const multiple = payments.length > 1;
  let body = `${ctx.seller_name_cn}收到${ctx.buyer_name}${paymentPhrase(payments)}${multiple ? `，合计${ctx.payment_gross_text}` : ''}，是一笔货物出口海运运输款项。`;
  if (ctx.buyer_is_person_text === '公司') {
    body += `因付款公司没有公章，特由该公司负责人${ctx.responsible_person}签字，签字后该合同具有法律效力。我司保证此笔交易的真实性。`;
  } else {
    body += '我司保证此笔交易的真实性。';
  }
  body += `如后续因此笔交易而给${ctx.commitment_recipient}带来的任何纠纷，皆由我司及业务员${ctx.sales_name}（身份证号码${ctx.sales_id_no}）共同承担。谢谢！`;
  return (
    <div className="doc-letter">
      <h1>承诺书</h1>
      <p>{body}</p>
      <div className="letter-sign">
        <div>{ctx.seller_name_cn}</div>
        <div>{ctx.commitment_date_cn}</div>
      </div>
    </div>
  );
}

function ConfirmationPreview({ ctx }) {
  const payments = ctx.payment_entries || [];
  const multiple = payments.length > 1;
  return (
    <div className="doc-letter">
      <h1>款项性质确认书</h1>
      <p className="no-indent">{ctx.confirm_recipient}：</p>
      {multiple ? payments.map((p, i) => (
        <React.Fragment key={i}>
          <p>本公司于 {p.date_cn_ymd} 收到下列款项：</p>
          <p className="no-indent">币种/金额：{p.amount_text}</p>
          <p className="no-indent">汇款人：{ctx.payer_name}</p>
        </React.Fragment>
      )) : (
        <>
          <p>本公司于 {ctx.payment_date_ymd_cn} 收到下列款项：</p>
          <p className="no-indent">币种/金额：{ctx.net_currency_amount}</p>
          <p className="no-indent">汇款人：{ctx.payer_name}</p>
        </>
      )}
      <p>
        {multiple ? `该笔款项合计 ${ctx.net_currency_amount}` : `该笔款项${ctx.net_currency_amount}`}，是一笔货物出口海运运输款项。
        货物从中国运输到{ctx.country_cn}。我司与{ctx.confirmation_counterparty}签订了合同及开了形式发票金额为{ctx.net_currency_amount}。
        此交易成本费用 元，付了运输代理费共计 元。
      </p>
      <p>本公司（本人）确认该笔款项为出口海运费，并确认：</p>
      <p className="no-indent">{ctx.check_yes}该笔资金与本公司经营情况一致</p>
      <p className="no-indent">{ctx.check_no}该笔资金与本公司经营情况不一致，具体说明如下{ctx.check_no === '☑' ? `：${ctx.confirmation_note}` : ''}</p>
      <div className="letter-sign">
        <div>{ctx.seller_name_cn}</div>
        <div>{ctx.issue_date_cn}</div>
      </div>
    </div>
  );
}

function CnyStatementPreview({ ctx }) {
  return (
    <div className="doc-cny">
      <div className="cny-attach">附件 2</div>
      <h1>跨境业务人民币结算收款说明</h1>
      <p className="cny-date">收款日期：{ctx.payment_date_cny_form}</p>
      <table className="cny-table">
        <tbody>
          <tr><td colSpan={4}>收款人名称：{ctx.seller_name_cn}</td></tr>
          <tr><td colSpan={4}>组织机构代码（身份证件号码）：{ctx.seller_credit_code}</td></tr>
          <tr><td colSpan={4}>收款金额合计：{ctx.received_amount_cny_form} 元</td></tr>
          <tr><td colSpan={4} className="cny-center">货物贸易金额：　　　　元</td></tr>
          <tr><td>预收货款项下：　　元</td><td>占合同金额比例：　%</td><td>期末　天后报关（结账期）</td><td /></tr>
          <tr><td>已报关</td><td colSpan={3}>一般贸易／进料加工／来料加工／其他贸易／边境贸易等（略）</td></tr>
          <tr><td colSpan={4}>无货物报关项下：{ctx.received_amount_cny_form} 元</td></tr>
          <tr><td colSpan={4} className="cny-center">服务贸易金额：{ctx.received_amount_cny_form} 元</td></tr>
          <tr><td colSpan={4}>国际收支编码：{ctx.cny_bop_code}</td></tr>
          <tr><td>直接投资金额：　　元</td><td>国际收支编码：</td><td>证券投资金额：　　元</td><td>国际收支编码：</td></tr>
          <tr><td>其他投资金额：　　元</td><td>国际收支编码：</td><td>收益与经常转移金额：　　元</td><td>国际收支编码：</td></tr>
          <tr><td>资本账户金额：　　元</td><td>国际收支编码：</td><td colSpan={2} /></tr>
          <tr><td colSpan={4}>备注：{ctx.cny_remark}</td></tr>
          <tr><td colSpan={4}>本企业申明：本表所填内容真实无误。如有虚假，视为违反跨境人民币结算管理规定，将承担相应后果。</td></tr>
        </tbody>
      </table>
      <div className="cny-foot">单位公章或财务专用章　　填报人：　　　　联系电话：</div>
      <div className="cny-notes">
        <strong>填表说明：</strong>一般贸易、来料加工贸易、进料加工贸易、边境贸易、其他贸易；无货物报关指未达到海关规定申报金额的邮寄进口或从境外付款但境内交货等方式。
      </div>
    </div>
  );
}

function PackingListPreview({ ctx }) {
  return (
    <div className="doc-packing">
      <table className="pl-table">
        <tbody>
          <tr>
            <td className="pl-party" rowSpan={3}>
              <div className="pl-label">EXPORTER</div>
              <div>{ctx.seller_name_en}</div>
              <div>{ctx.seller_address}</div>
              <div>{ctx.seller_phone}</div>
            </td>
            <td colSpan={4} className="pl-title" rowSpan={3}>PACKING LIST</td>
          </tr>
          <tr />
          <tr />
          <tr>
            <td className="pl-party" colSpan={2} rowSpan={2}>
              <div className="pl-label">IMPORTER</div>
              <div>{ctx.buyer_name}</div>
              <div>{ctx.buyer_address}</div>
              <div>{ctx.buyer_phone}</div>
            </td>
            <td className="pl-meta-label">P/L DATE:</td>
            <td className="pl-meta">{ctx.packing_date_slash}</td>
          </tr>
          <tr>
            <td className="pl-meta-label">INVOICE NO.:</td>
            <td className="pl-meta">{ctx.invoice_no}</td>
          </tr>
          <tr>
            <td className="pl-party" colSpan={2} rowSpan={2}><div className="pl-label">THE ENTRUSTED PARTY</div></td>
            <td className="pl-meta-label">INVOICE DATE:</td>
            <td className="pl-meta">{ctx.invoice_date_slash}</td>
          </tr>
          <tr>
            <td className="pl-meta-label">Bill of Lading No.:</td>
            <td className="pl-meta">{ctx.bl_no}</td>
          </tr>
          <tr>
            <td colSpan={2} className="pl-port"><span>Port of loading:</span> {ctx.packing_pol}</td>
            <td colSpan={3} className="pl-port"><span>Port of discharge:</span> {ctx.packing_pod_upper}</td>
          </tr>
          <tr className="pl-head"><td>Marks</td><td>Description of goods;<br />Commodity No.</td><td>Quantity</td><td>Package</td><td>G.W</td><td>N.W</td><td>Meas.</td></tr>
          <tr><td>{ctx.marks}</td><td>{ctx.goods_description}</td><td /><td>{ctx.packing_package_qty}</td><td>{ctx.packing_gross_weight}</td><td>{ctx.packing_net_weight}</td><td>{ctx.packing_volume}</td></tr>
          <tr><td colSpan={3} className="right bold">Total amount:</td><td>{ctx.packing_package_qty}</td><td>{ctx.packing_gross_weight}</td><td>{ctx.packing_net_weight}</td><td>{ctx.packing_volume}</td></tr>
          <tr><td colSpan={2} rowSpan={2} className="pl-stamp" /><td colSpan={5} rowSpan={2} className="pl-stamp-text">The entrusted party stamp an signature</td></tr>
          <tr />
        </tbody>
      </table>
    </div>
  );
}

function AirWaybillPreview({ ctx }) {
  return (
    <div className="doc-air">
      <div className="air-grid air-head">
        <div className="air-shipper">
          <span>Shipper’s Name and address</span>
          <b>Company name:{ctx.seller_name_en}</b>
        </div>
        <div className="air-awb">
          <small>Not negotiable</small>
          <strong>Air Waybill</strong>
          <small>issued by</small>
        </div>
      </div>
      <div className="air-grid air-consignee-row">
        <div>
          <span>Consignee’s Name and address</span>
          <div className="air-consignee">{ctx.buyer_name}</div>
          <div>Attn: {ctx.responsible_person}</div>
          <div>{ctx.buyer_address}</div>
          <div>TEL: {ctx.buyer_phone}</div>
        </div>
        <div className="air-terms">
          <div>Copies 1,2 and 3 of this Air Waybill are originals and have the same validity</div>
          <p>It is agreed that the goods described herein are accepted for carriage in apparent good order and condition (except as noted) and SUBJECT TO THE CONDITION OF CONTRACT ON THE REVERSE HEREOF. ALL GOODS MAY BE CARRIED BY ANY OTHER MEANS INCLUDING ROAD OR ANY OTHER CARRIER UNLESS SPECIFIC CONTRARY INSTRUCTION IS DRAWN TO THE NOTICE CONCERNING CARRIER'S LIMITATION OF LIABILITY.</p>
        </div>
      </div>
      <div className="air-grid air-agent-row">
        <div><span>Issuing Carrier’s Agent Name and City</span><b>{ctx.air_agent_city}</b></div>
        <div><span>Accounting Information</span></div>
      </div>
      <div className="air-grid air-agent-sub">
        <div><span>Agent’s IATA Code</span></div>
        <div><span>Account No</span></div>
      </div>
      <div className="air-grid air-departure">
        <div><span>Airport of Departure (Addr. of first Carrier) and requested routing</span><b>{ctx.air_departure}</b></div>
      </div>
      <div className="air-grid air-route">
        <div><span>to</span><b>{ctx.destination_label}</b></div>
        <div><span>By first Carrier</span></div>
        <div><span>Routing and Destination</span><b>{ctx.air_routing}</b></div>
        <div><span>Currency</span></div>
        <div><span>Chgs. code</span></div>
        <div><span>Declared Value for Carriage</span><b>NVD</b></div>
        <div><span>Declared Value for Customs</span><b>AS PER INV</b></div>
      </div>
      <div className="air-grid air-dest">
        <div><span>Airport of Destination</span><b>{ctx.air_destination}</b></div>
        <div><span>Flight/Date</span><b>{ctx.vessel_voyage}</b></div>
        <div><span>Amount of Insurance</span><b>NIL</b></div>
      </div>
      <table className="air-goods">
        <thead>
          <tr>
            <th>No. of<br />pieces<br />RCP</th>
            <th>Gross<br />Weight</th>
            <th>kg<br />lb</th>
            <th>Rate<br />Class</th>
            <th>Commodity<br />Item No.</th>
            <th>Chargeable<br />Weight</th>
            <th>Rate<br />Charge</th>
            <th>Total</th>
            <th>Nature and Quantity of Goods<br /><small>(incl. Dimensions or Volume)</small></th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>{ctx.air_pieces}</td>
            <td>{ctx.air_gross_weight}</td>
            <td>{ctx.air_weight_unit}</td>
            <td>{ctx.air_rate_class}</td>
            <td>{ctx.goods_description}</td>
            <td>{ctx.air_chargeable_weight}</td>
            <td>{ctx.air_rate_charge}</td>
            <td />
            <td>{ctx.air_nature}</td>
          </tr>
        </tbody>
      </table>
      <div className="air-grid air-charges">
        <div><span>Prepaid</span><b>Weight Charge</b><span>Collect</span></div>
        <div><span>Other charges</span></div>
      </div>
      <div className="air-body-small">
        Shipper certifies that the particulars on the face hereof are correct and that insofar as any part of the consignment contains dangerous goods, such part is properly described by name and is in proper condition for carriage by air according to the applicable Dangerous Goods Regulations.
      </div>
      <div className="air-signature">Signature of Shipper or Agent</div>
      <div className="air-executed">
        <span>Executed on <i>(Date)</i></span>
        <span><i>(Place)</i></span>
        <span>Signature of Issuing Carrier or its Agent</span>
      </div>
      <div className="air-original">ORIGINAL 4 (FOR SHIPPER)</div>
    </div>
  );
}

function BillOfLadingPreview({ ctx, tpl }) {
  const isGlobal = tpl.family === 'global';
  return (
    <div className="doc-bl">
      <div className="bl-top">
        <div>
          <div className="bl-label">SHIPPER</div>
          <div>{ctx.seller_name_en}</div>
        </div>
        <div className="bl-no">BILL OF LADING NO.:{ctx.bl_no}</div>
      </div>
      <div className="bl-row2">
        <div>
          <div className="bl-label">CONSIGNEE</div>
          <div>{ctx.buyer_name}</div>
          <div>{ctx.buyer_address}</div>
          <div>{ctx.buyer_phone}</div>
        </div>
        <div className="bl-note">Received in external apparent good order and condition except as otherwise noted. The total number of packages or units stuffed in the container, the description of the goods and the weights shown on this Bill of Lading are furnished by the shipper, and which the carrier have no reasonable means of checking and is not part of this Bill of Lading.</div>
      </div>
      <div className="bl-row3">
        <div>
          <div className="bl-label">NOTIFY</div>
          <div>SAME AS CONSIGNEE</div>
          <div className="bl-port-grid">
            <div><small>* Pre-carriage by</small><div>{ctx.vessel_voyage}</div></div>
            <div><small>* Place of receipt</small><div>{ctx.pol}</div></div>
            <div><small>* Port of discharge</small><div>{ctx.pod}</div></div>
            <div><small>* Final destination (if on-carriage)</small><div>{ctx.bl_final_destination}</div></div>
          </div>
        </div>
        <div><div className="bl-label">AGENT AT DESTINATION:</div></div>
      </div>
      <table className="bl-table">
        <thead>
          <tr><th>Marks and No.</th><th>No. of ctns or Pkgs.</th><th>Description of Goods</th><th>GrossWeight(KGS)</th><th>Measurement(CBM)</th></tr>
        </thead>
        <tbody>
          <tr><td>{ctx.marks}</td><td>{ctx.bl_package_qty}</td><td>{ctx.goods_description}</td><td>{ctx.bl_gross_weight}</td><td>{ctx.bl_volume}</td></tr>
          <tr className="bl-fill"><td colSpan={5}><div className="bl-middle">CFS TO CFS</div><div className="bl-dates">Shipped on Board the Vessel Date {ctx.shipment_date}<br />Place and Date of Issue {ctx.bill_issue_date}</div></td></tr>
        </tbody>
      </table>
      <div className="bl-bottom">
        <div className="bl-bottom-left">Above-mentioned particulars declared by Shipper<br /><span className="bl-mini">Specification of freight and charges</span><span className="bl-mini">Freight/tones</span><span className="bl-mini">Prepaid</span><span className="bl-mini">Collect</span></div>
        <div className="bl-terms">RECEIVED by the Carrier the Goods as specified above in apparent good order and condition unless otherwise stated, to be transported to such place as agreed, authorized or permitted herein and subject to all the terms and conditions appearing on the front and reverse of this bill of lading. In WITNESS whereof three (3) original Bills of Lading have been signed if not otherwise stated above.</div>
      </div>
      <div className="bl-foot">
        <div>Freight payable at</div>
        <div>Place and date of issue</div>
        <div>Number of original Bs / L : THREE</div>
      </div>
      {isGlobal && <div className="bl-mini-foot">FREIGHT PREPAID</div>}
      {!isGlobal && <div className="bl-mini-foot">FREIGHT PREPAID</div>}
    </div>
  );
}

export const PREVIEW_HEADERS = {
  invoice: '形式发票 PI',
  contract: '销售合同',
  commitment: '承诺书',
  confirmation: '款项性质确认书',
  bill_of_lading: '提单（海运 B/L / 空运 Air Waybill）',
  packing_list: '装箱单',
  cny_statement: '跨境业务人民币结算收款说明',
};

export default function DocumentPreview({ order, docType }) {
  const ctx = buildContext(order);
  const tpl = TEMPLATE_BY_CODE[order.templateCode];
  if (!ctx || !tpl) return <div className="preview-empty">当前资料还不能生成预览，请先修正问题。</div>;
  let body = null;
  if (docType === 'invoice') body = <InvoicePreview ctx={ctx} tpl={tpl} />;
  else if (docType === 'contract') body = <ContractPreview ctx={ctx} tpl={tpl} />;
  else if (docType === 'commitment') body = <CommitmentPreview ctx={ctx} />;
  else if (docType === 'confirmation') body = <ConfirmationPreview ctx={ctx} />;
  else if (docType === 'bill_of_lading') {
    if (order.transport_mode === '空运') body = <AirWaybillPreview ctx={ctx} />;
    else if (order.transport_mode === '海运') body = <BillOfLadingPreview ctx={ctx} tpl={tpl} />;
    else body = <div className="preview-empty">请先在左侧选择运输方式（海运 / 空运），再生成对应提单版式。</div>;
  }
  else if (docType === 'packing_list') body = <PackingListPreview ctx={ctx} />;
  else if (docType === 'cny_statement') body = <CnyStatementPreview ctx={ctx} />;
  return <div className={`paper paper-${docType}`}>{body}</div>;
}
