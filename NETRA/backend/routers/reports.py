# This module prepares report data and downloadable exports.
from datetime import datetime
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import HTMLResponse
from sqlalchemy.orm import Session

from backend.database import get_db
from backend import schemas
from backend.services import report_service

router = APIRouter(prefix="/api/reports", tags=["reports"])


@router.get("/types")
def get_report_types():
    """Returns the list of available network report types."""
    return [
        {"id": k, "title": v} for k, v in report_service.REPORT_TYPES.items()
    ]


@router.get("/view", response_model=schemas.ReportResponse)
def view_report_data(
    report_type: str = Query("device_inventory", description="Report identifier"),
    start_date: Optional[str] = Query(None, description="Start date (YYYY-MM-DD)"),
    end_date: Optional[str] = Query(None, description="End date (YYYY-MM-DD)"),
    db: Session = Depends(get_db)
):
    """Generates structured report records using actual database telemetry."""
    t_clean = report_type.strip().lower()
    if t_clean not in report_service.REPORT_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid report type '{report_type}'. Allowed: {list(report_service.REPORT_TYPES.keys())}"
        )

    # Parse date filters
    dt_start = None
    dt_end = None
    date_range_str = "All Available Records"
    try:
        if start_date:
            dt_start = datetime.strptime(start_date.strip(), "%Y-%m-%d")
        if end_date:
            dt_end = datetime.strptime(end_date.strip(), "%Y-%m-%d").replace(hour=23, minute=59, second=59)

        if dt_start and dt_end:
            date_range_str = f"{start_date} to {end_date}"
        elif dt_start:
            date_range_str = f"From {start_date}"
        elif dt_end:
            date_range_str = f"Until {end_date}"
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format. Expected YYYY-MM-DD.")

    data = report_service.get_report_data(db, t_clean, dt_start, dt_end)

    metadata = schemas.ReportMetadata(
        report_type=t_clean,
        title=report_service.REPORT_TYPES[t_clean],
        generated_at=datetime.utcnow(),
        date_range=date_range_str,
        total_records=len(data)
    )

    return schemas.ReportResponse(metadata=metadata, records=data)


@router.get("/export/csv")
def export_report_csv(
    report_type: str = Query("device_inventory", description="Report identifier"),
    start_date: Optional[str] = Query(None, description="Start date (YYYY-MM-DD)"),
    end_date: Optional[str] = Query(None, description="End date (YYYY-MM-DD)"),
    db: Session = Depends(get_db)
):
    """Exports actual network telemetry records as a downloadable RFC 4180 CSV file."""
    t_clean = report_type.strip().lower()
    if t_clean not in report_service.REPORT_TYPES:
        raise HTTPException(status_code=400, detail=f"Invalid report type '{report_type}'.")

    dt_start = None
    dt_end = None
    try:
        if start_date:
            dt_start = datetime.strptime(start_date.strip(), "%Y-%m-%d")
        if end_date:
            dt_end = datetime.strptime(end_date.strip(), "%Y-%m-%d").replace(hour=23, minute=59, second=59)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format. Expected YYYY-MM-DD.")

    data = report_service.get_report_data(db, t_clean, dt_start, dt_end)
    title = report_service.REPORT_TYPES[t_clean]
    csv_content = report_service.export_report_to_csv(title, data)

    filename = f"netra_{t_clean}_{datetime.utcnow().strftime('%Y%m%d_%H%M%S')}.csv"
    return Response(
        content=csv_content,
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"}
    )


@router.get("/export/html", response_class=HTMLResponse)
def export_report_html(
    report_type: str = Query("device_inventory", description="Report identifier"),
    start_date: Optional[str] = Query(None, description="Start date (YYYY-MM-DD)"),
    end_date: Optional[str] = Query(None, description="End date (YYYY-MM-DD)"),
    db: Session = Depends(get_db)
):
    """Renders a print-ready, professional HTML report formatted for browser printing and PDF saving."""
    t_clean = report_type.strip().lower()
    if t_clean not in report_service.REPORT_TYPES:
        raise HTTPException(status_code=400, detail=f"Invalid report type '{report_type}'.")

    dt_start = None
    dt_end = None
    date_range_str = "All Available Records"
    try:
        if start_date:
            dt_start = datetime.strptime(start_date.strip(), "%Y-%m-%d")
        if end_date:
            dt_end = datetime.strptime(end_date.strip(), "%Y-%m-%d").replace(hour=23, minute=59, second=59)

        if dt_start and dt_end:
            date_range_str = f"{start_date} to {end_date}"
        elif dt_start:
            date_range_str = f"From {start_date}"
        elif dt_end:
            date_range_str = f"Until {end_date}"
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format. Expected YYYY-MM-DD.")

    data = report_service.get_report_data(db, t_clean, dt_start, dt_end)
    title = report_service.REPORT_TYPES[t_clean]
    html_content = report_service.export_report_to_html(title, t_clean, data, date_range_str)

    return HTMLResponse(content=html_content)
