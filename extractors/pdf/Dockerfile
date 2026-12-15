# The PDF extractor as a Lambda container image (infra/lib/pipeline-stack.ts builds it for arm64).
FROM public.ecr.aws/lambda/python:3.12

COPY requirements.txt ${LAMBDA_TASK_ROOT}/
RUN pip install --no-cache-dir -r ${LAMBDA_TASK_ROOT}/requirements.txt

# assay's pdfextract (copied by sync_pdfextract.py) and the adapter to contracts/extract.
COPY src/ ${LAMBDA_TASK_ROOT}/src/
COPY extractor/ ${LAMBDA_TASK_ROOT}/extractor/
COPY SOURCE.txt ${LAMBDA_TASK_ROOT}/

CMD ["extractor.handler.handler"]
