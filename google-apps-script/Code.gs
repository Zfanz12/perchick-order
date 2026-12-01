/**
 * ============================================================================
 * PERCHICK - Perfectly Chicken (Market Day Edition)
 * Google Apps Script: Simpan Bukti Bayar ke Google Drive + Rekap ke Google Sheets
 *
 * File Spreadsheet TETAP SAMA, tetapi pesanan Market Day otomatis masuk ke
 * tab/sheet terpisah bernama "Market Day" (tanpa mengganggu sheet "Orders" lama).
 *
 * Cara update Apps Script tanpa mengganti URL Web App:
 * 1. Buka Google Sheets -> Extensions -> Apps Script
 * 2. Ganti seluruh isi Code.gs dengan file ini lalu Save
 * 3. Klik Deploy -> Manage deployments -> Edit (ikon pensil) -> Version: New version -> Deploy
 * ============================================================================
 */

var DRIVE_FOLDER_NAME = 'PERCHICK - Bukti Pembayaran';
var DEFAULT_SHEET_NAME = 'Market Day';
var LEGACY_SHEET_NAME = 'Orders';

function formatRupiah(amount) {
  var num = Math.round(Number(amount) || 0);
  return 'Rp' + num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function getOrCreateDriveFolder(folderName) {
  var folders = DriveApp.getFoldersByName(folderName);
  if (folders.hasNext()) {
    return folders.next();
  }
  return DriveApp.createFolder(folderName);
}

function savePaymentProofToDrive(orderId, paymentProof) {
  if (!paymentProof || !paymentProof.previewDataUrl) {
    return '-';
  }

  var parts = paymentProof.previewDataUrl.split(',');
  if (parts.length < 2) {
    return '-';
  }

  var base64Data = parts[1];
  var mimeType = paymentProof.mimeType || 'image/jpeg';
  var ext = mimeType.indexOf('png') !== -1 ? 'png' : 'jpg';
  var blob = Utilities.newBlob(
    Utilities.base64Decode(base64Data),
    mimeType,
    orderId + '-bukti-qris.' + ext
  );

  var folder = getOrCreateDriveFolder(DRIVE_FOLDER_NAME);
  var file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  return file.getUrl();
}

function applyColumnWidths(sheet, widths) {
  for (var i = 0; i < widths.length; i++) {
    sheet.setColumnWidth(i + 1, widths[i]);
  }
}

function getOrCreateTargetSheet(sheetName, isLegacyOrders) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(sheetName);

  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }

  if (sheet.getLastRow() === 0) {
    var headers = isLegacyOrders
      ? [
          'Order ID',
          'Waktu',
          'Nama',
          'No. WhatsApp',
          'Detail Pesanan',
          'Subtotal/Paket',
          'Total Bayar',
          'Catatan',
          'Jadwal',
          'Metode',
          'Link Google Map',
          'Alamat Lengkap',
          'Link Bukti Pembayaran'
        ]
      : [
          'Order ID',
          'Waktu',
          'Nama',
          'No. WhatsApp',
          'Detail Pesanan',
          'Total Porsi',
          'Subtotal/Paket',
          'Total Bayar',
          'Bonus Zine',
          'Catatan',
          'Event',
          'Metode & Lokasi Pickup',
          'Link Bukti Pembayaran'
        ];

    var widths = isLegacyOrders
      ? [130, 135, 160, 130, 320, 130, 130, 180, 150, 95, 220, 280, 240]
      : [130, 135, 160, 130, 320, 95, 130, 130, 175, 200, 120, 185, 240];

    sheet.appendRow(headers);

    var headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setFontWeight('bold');
    headerRange.setBackground('#FFC72C');
    headerRange.setFontColor('#1C1917');
    sheet.setFrozenRows(1);
    applyColumnWidths(sheet, widths);
  }

  return sheet;
}

function doPost(e) {
  try {
    var raw = '{}';
    if (e && e.postData && e.postData.contents) {
      raw = e.postData.contents;
    }
    var data = JSON.parse(raw);

    var requestedSheetName =
      data.sheetName && String(data.sheetName).trim()
        ? String(data.sheetName).trim()
        : data.batch === 'BATCH_3'
          ? LEGACY_SHEET_NAME
          : DEFAULT_SHEET_NAME;

    var isLegacyOrders = requestedSheetName === LEGACY_SHEET_NAME;
    var proofUrl = savePaymentProofToDrive(data.orderId || 'ORDER', data.paymentProof);
    var sheet = getOrCreateTargetSheet(requestedSheetName, isLegacyOrders);

    var itemsSummary = '-';
    var subtotalLines = formatRupiah(0);
    var totalItems = 0;

    if (Array.isArray(data.items) && data.items.length > 0) {
      itemsSummary = data.items
        .map(function (item) {
          var qty = Number(item.quantity) || 0;
          totalItems += qty;
          var mushroomText = item.addMushroom ? ' + Mushroom' : '';
          return (
            item.quantity +
            'x ' +
            item.packageName +
            ' (' +
            item.sidesLabel +
            ' - ' +
            item.sauceName +
            mushroomText +
            ')'
          );
        })
        .join('\n');

      subtotalLines = data.items
        .map(function (item) {
          return formatRupiah(item.lineTotal || 0);
        })
        .join('\n');
    }

    var customer = data.customer || {};
    var pricing = data.pricing || {};
    var schedule = data.deliverySchedule || {};
    var resolvedTotalItems = Number(pricing.totalItems) || totalItems;

    var waktuFormatted = Utilities.formatDate(
      new Date(),
      'Asia/Jakarta',
      'dd/MM/yyyy HH:mm'
    );

    if (isLegacyOrders) {
      var mapsUrl = '-';
      if (customer.mapPin && customer.mapPin.googleMapsUrl) {
        mapsUrl = customer.mapPin.googleMapsUrl;
      }

      sheet.appendRow([
        data.orderId || '-',
        waktuFormatted,
        customer.fullName || '-',
        "'" + (customer.whatsapp || '-'),
        itemsSummary,
        subtotalLines,
        formatRupiah(pricing.grandTotal || 0),
        customer.notes || '-',
        schedule.dayLabel || '-',
        customer.fulfillmentMethod || '-',
        mapsUrl,
        customer.address || '-',
        proofUrl
      ]);
    } else {
      var freeZineEligible =
        typeof data.freeZineEligible === 'boolean'
          ? data.freeZineEligible
          : resolvedTotalItems >= 3;
      var bonusZineLabel = freeZineEligible ? 'FREE Zine Buku Resep' : '-';
      var pickupLocation = data.pickupLocation || 'Tenant F-11-R';

      sheet.appendRow([
        data.orderId || '-',
        waktuFormatted,
        customer.fullName || '-',
        "'" + (customer.whatsapp || '-'),
        itemsSummary,
        resolvedTotalItems + ' porsi',
        subtotalLines,
        formatRupiah(pricing.grandTotal || 0),
        bonusZineLabel,
        customer.notes || '-',
        schedule.dayLabel || 'Market Day',
        'Pickup Only - ' + pickupLocation,
        proofUrl
      ]);
    }

    var lastRow = sheet.getLastRow();
    var rowRange = sheet.getRange(lastRow, 1, 1, 13);
    rowRange.setVerticalAlignment('top');
    rowRange.setWrap(true);

    return ContentService.createTextOutput(
      JSON.stringify({
        ok: true,
        sheetName: requestedSheetName,
        orderId: data.orderId,
        proofUrl: proofUrl
      })
    ).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(
      JSON.stringify({ ok: false, error: String(err) })
    ).setMimeType(ContentService.MimeType.JSON);
  }
}
