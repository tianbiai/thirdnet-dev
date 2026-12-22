# 试验台用的 SVN 服务（svnserve，svn:// 协议，内置账号文件）。凭据只在本机试验台有效。
FROM alpine:3.21

RUN apk add --no-cache subversion

COPY svnserve.conf /etc/svnserve.conf
COPY passwd /etc/svn-passwd
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 3690
VOLUME /var/opt/svn
ENTRYPOINT ["/entrypoint.sh"]
