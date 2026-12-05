# Картотека — книжная библиотека на VPS в Нидерландах (iOS PWA)

Единое приложение (фронтенд + серверный ИИ-бэкенд в Европе) на вашем сервере `82.21.153.32`.

## Основной адрес (HTTPS, работает из РФ без VPN и без пин-кодов)
**https://books.82.21.153.32.sslip.io/**

## Где всё лежит на сервере `82.21.153.32`
- Статика фронтенда (раздаётся напрямую через `nginx`): `/var/www/kartoteka/`
- Серверный ИИ-модуль (Python `systemd` на порту `127.0.0.1:8095`): `/opt/kartoteka/vps_api.py`
- Ключ OpenRouter (закрыт правами `600`, никогда не отдаётся наружу): `/opt/kartoteka/.env`
- Служба автозапуска: `/etc/systemd/system/kartoteka.service` (`systemctl status kartoteka`)
- Конфиг Nginx + SSL Let's Encrypt: `/etc/nginx/sites-available/kartoteka.conf`
