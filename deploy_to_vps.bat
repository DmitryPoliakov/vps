@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Загрузка обновлений Картотеки на VPS 82.21.153.32...
scp index.html styles.css manifest.json sw.js vps:/var/www/kartoteka/
scp js\app.js js\data.js vps:/var/www/kartoteka/js/
scp vps_api.py vps:/opt/kartoteka/vps_api.py
ssh vps "systemctl restart kartoteka"
echo Готово! Сайт обновлён: https://books.82.21.153.32.sslip.io/
pause
