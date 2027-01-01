/***** TỰ ĐỘNG XÓA ẢNH CŨ *****/
const DON_FOLDER_IDS = [
  "1I29rRyY1W00MKQC89sQ2_HJmLbmNdrVY", // ảnh Báo cáo vệ sinh
];
const DON_SO_THANG = 2; // xóa ảnh có ngày sửa đổi cũ hơn số tháng này

// 1) Chạy trước: chỉ đếm, KHÔNG xóa
function xemTruocAnhCu() {
  quetAnhCu_(false);
}

// 2) Xóa: chuyển vào Thùng rác (Drive tự xóa hẳn sau 30 ngày)
function xoaAnhCu() {
  quetAnhCu_(true);
}

// 3) Chạy 1 lần để hẹn giờ tự xóa mỗi ngày, khoảng 2 giờ sáng
function caiDatXoaTuDong() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === "xoaAnhCu")
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("xoaAnhCu").timeBased().everyDays(1).atHour(2).inTimezone("Asia/Bangkok").create();
  console.log("Đã hẹn giờ xóa ảnh cũ mỗi ngày.");
}

function mocThoiGian_(now) {
  const d = new Date(now.getTime());
  d.setDate(1);
  d.setMonth(d.getMonth() - DON_SO_THANG);
  // 30/04 lùi 2 tháng là 28/02, không bị tràn sang tháng 3
  const cuoiThang = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(now.getDate(), cuoiThang));
  return d;
}

function quetAnhCu_(xoaThat) {
  const batDau = Date.now();
  const moc = mocThoiGian_(new Date());
  const query = `modifiedDate < '${moc.toISOString()}' and mimeType contains 'image/' and trashed = false`;
  let dem = 0;
  let loi = 0;

  for (const folderId of DON_FOLDER_IDS) {
    const files = DriveApp.getFolderById(folderId).searchFiles(query);
    while (files.hasNext()) {
      // Apps Script giới hạn 6 phút; phần còn lại để lần chạy sau
      if (Date.now() - batDau > 5 * 60 * 1000) {
        console.log("Hết thời gian, lần chạy sau sẽ làm tiếp.");
        break;
      }
      const file = files.next();
      if (file.getLastUpdated() >= moc) continue;
      try {
        if (xoaThat) file.setTrashed(true);
        dem++;
      } catch (err) {
        loi++;
        if (loi <= 5) console.log(`Không xóa được "${file.getName()}": ${err.message}`);
      }
    }
  }
  console.log(`Mốc: ${moc.toISOString()}. ${xoaThat ? "Đã xóa" : "Sẽ xóa"}: ${dem} ảnh. Không xóa được: ${loi}.`);
}
