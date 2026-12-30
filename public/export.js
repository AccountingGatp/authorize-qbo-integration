function downloadReport(name,format,records){
 const data=[Object.keys(records[0]),...records.map(Object.values)]
 const csvCell=value=>{
  if(typeof value==='number')return value
  const s=String(value??'')
  return '"'+(/^\s*[=+@-]|^[\t\r\n]/.test(s)?"'":"")+s.replaceAll('"','""')+'"'
 }
 const blob=format==='csv'
  ?new Blob(['\uFEFF',data.map(row=>row.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'})
  :new Blob([workbook(data)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})
 const link=document.createElement('a')
 link.href=URL.createObjectURL(blob)
 link.download=name+'.'+format
 link.click()
 setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}

// Inline strings preserve IDs and prevent spreadsheet formula evaluation.
function workbook(data){
 const sheetNS='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
 const relNS='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
 const xml=s=>String(s??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
 const cell=v=>typeof v==='number'?'<c><v>'+v+'</v></c>':'<c t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>'
 const relationships=(type,path)=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+relNS+'/'+type+'" Target="'+path+'"/></Relationships>'
 const files={
  '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
  '_rels/.rels':relationships('officeDocument','xl/workbook.xml'),
  'xl/workbook.xml':'<workbook xmlns="'+sheetNS+'" xmlns:r="'+relNS+'"><sheets><sheet name="Transactions" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels':relationships('worksheet','worksheets/sheet1.xml'),
  'xl/worksheets/sheet1.xml':'<worksheet xmlns="'+sheetNS+'"><cols><col min="1" max="'+data[0].length+'" width="25" customWidth="1"/></cols><sheetData>'+data.map(row=>'<row>'+row.map(cell).join('')+'</row>').join('')+'</sheetData></worksheet>'
 }
 return fflate.zipSync(Object.fromEntries(Object.entries(files).map(([k,v])=>[k,fflate.strToU8(v)])),{level:1})
}
