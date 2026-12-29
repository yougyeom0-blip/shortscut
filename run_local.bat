@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

echo ============================================================
echo  쇼츠컷 (Shortscut) - Windows 로컬 실행기
echo ============================================================
echo.

where python >nul 2>nul
if errorlevel 1 (
  echo [오류] Python 3 가 필요합니다. https://www.python.org/downloads/ 에서 설치하세요.
  echo        설치 화면에서 "Add python.exe to PATH" 를 꼭 체크하세요.
  pause
  exit /b 1
)

where ffmpeg >nul 2>nul
if errorlevel 1 (
  echo [오류] FFmpeg 가 필요합니다.
  echo        PowerShell 에서:  winget install Gyan.FFmpeg
  echo        설치 후 새 명령 창을 열어 다시 실행하세요.
  pause
  exit /b 1
)

python -c "import yt_dlp" >nul 2>nul
if errorlevel 1 (
  echo [준비] yt-dlp 설치 중...
  python -m pip install --upgrade yt-dlp
)

if "%~1"=="" goto interactive

if not exist "%~1" (
  echo [오류] 파일을 찾을 수 없습니다: %~1
  echo        예:  run_local.bat payload.json
  pause
  exit /b 1
)

echo [실행] payload 파일: %~1
python scripts\make_shorts.py --payload "%~1" --outdir output
goto done

:interactive
echo 1단계) 유튜브 영상 링크를 붙여넣고 Enter
set /p YTURL= 링크: 
if "%YTURL%"=="" (
  echo 링크가 비어 있습니다.
  pause
  exit /b 1
)
echo.
echo 2단계) 컷 구간 (예: 0:12-0:42   여러 개는 쉼표로: 0:12-0:42,1:30-2:05)
echo        뒤에 |하단 자막|컷 제목 을 붙여도 됩니다. 예: 0:12-0:42|핵심만 정리|이거 진짜임
set /p CUTS= 구간: 
echo.
echo 3단계) 상단 훅 제목 (비워도 됨)
set /p TITLE= 제목: 
echo.
echo 4단계) 스타일 선택
echo    1) 다크 게임뉴스   2) 속보 옐로우     3) 네온 바이럴
echo    4) 미니멀 화이트   5) 블랙 시네마     6) 레트로 아케이드
set /p SNUM= 번호 (Enter = 1): 
if "%SNUM%"=="" set SNUM=1

set STYLE_ID=dark_news
if "%SNUM%"=="2" set STYLE_ID=breaking_yellow
if "%SNUM%"=="3" set STYLE_ID=neon_viral
if "%SNUM%"=="4" set STYLE_ID=minimal_white
if "%SNUM%"=="5" set STYLE_ID=black_cinema
if "%SNUM%"=="6" set STYLE_ID=retro_arcade

echo.
echo 5단계) 세로 화면 배치
echo    1) 블러 배경 + 원본 전체 (기본)   2) 중앙 크롭 (9:16 꽉 채움)
set /p CMODE= 번호 (Enter = 1): 
set CROP_MODE=blur
if "%CMODE%"=="2" set CROP_MODE=crop

echo.
echo [실행] 렌더링을 시작합니다. 결과는 output 폴더에 저장됩니다.
python scripts\make_shorts.py --url "%YTURL%" --cuts "%CUTS%" --title "%TITLE%" --style %STYLE_ID% --crop-mode %CROP_MODE% --outdir output

:done
echo.
echo ============================================================
echo  끝났습니다. output 폴더를 확인하세요. (short_1.mp4, meta.json ...)
echo ============================================================
pause
endlocal
